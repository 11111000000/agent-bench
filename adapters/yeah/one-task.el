;;; one-task.el --- run one Yeah turn for the agent bench -*- lexical-binding: t; -*-

;; Copyright (C) 2026  Petr Kosov
;;
;; This program is free software; you can redistribute it and/or modify
;; it under the terms of the Apache License, Version 2.0.

;;; Commentary:
;;
;; The Yeah half of the adapter contract.  The stand treats Yeah like any
;; other harness: the runner calls this file through a shell script, the
;; workspace and the prompt arrive in the environment, and the exit code
;; follows the contract of the stand:
;;
;;   0  the turn ran and ended, whatever the model answered
;;   2  the environment is incomplete
;;   3  Yeah or its provider configuration is not available
;;   4  the provider failed, so the agent was never measured
;;   1  the harness itself failed
;;
;; The driver is modelled on the benchmark runner of the Yeah repository
;; (bench/run-bench.el): the same tool allowlist, the same answerer, the
;; same system prompt, so that the Yeah that runs here is the Yeah that
;; the repository measures.

;;; Code:

(require 'cl-lib)
(require 'json)
(require 'subr-x)

(defvar agent-bench-yeah--tools
  '("read" "glob" "grep" "edit" "write" "bash" "job-status" "job-read"
    "elisp-check" "introspect" "finish")
  "The tools a benchmark task permits.
`finish' is among them because the system prompt asks the model to end the
run with it; a tool the prompt names while the permission refuses it is a
contradiction the model pays for in turns.")

(defun agent-bench-yeah--env (name)
  "Return the environment variable NAME, or nil when it is empty."
  (let ((value (getenv name)))
    (and (stringp value)
         (not (string-empty-p (string-trim value)))
         value)))

(defun agent-bench-yeah--answerer (request)
  "Answer REQUEST with the rules of the stand: the task tools, no more."
  (let ((action (plist-get request :action)))
    (if (member action agent-bench-yeah--tools)
        (list :effect :allow :reply :once)
      (list :effect :deny :reply :reject
            :reason (format "the benchmark does not allow %s" action)))))

(defun agent-bench-yeah--system (workspace)
  "Return the system prompt for WORKSPACE."
  (format "You are an agent inside Emacs, working in the task workspace %s. You have the tools: %s. Act with the tools; do not describe what you are about to do. Give every file and every command the absolute path inside %s, and give the bash tool that directory as its `directory' argument. When the work is done and you have checked it, call the finish tool with a summary."
          workspace
          (string-join agent-bench-yeah--tools ", ")
          workspace))

(defun agent-bench-yeah--tool-objects ()
  "Return the gptel descriptions of the tools the task permits."
  (require 'yeah-tools)
  (yeah-tools-names)
  (require 'yeah-gptel)
  (mapcar #'yeah-gptel-tool-for agent-bench-yeah--tools))

(defun agent-bench-yeah--wait (turn timeout)
  "Wait TIMEOUT seconds for TURN to finish; return the state it ended in."
  (let ((deadline (+ (float-time) timeout)))
    (while (and (not (yeah-turn-done turn)) (< (float-time) deadline))
      (accept-process-output nil 0.2))
    (yeah-turn-state turn)))

(defun agent-bench-yeah--records (path)
  "Return the records of the journal at PATH, as alists.
A journal that is not there is no records, and a line that is not a record
is skipped: a reader must not die on a journal a run left half written."
  (when (and (stringp path) (file-exists-p path))
    (with-temp-buffer
      (insert-file-contents path)
      (let (records)
        (goto-char (point-min))
        (while (not (eobp))
          (let ((line (buffer-substring-no-properties
                       (line-beginning-position) (line-end-position))))
            (when (and (not (string-empty-p (string-trim line)))
                       (ignore-errors
                         (json-parse-string line :object-type 'alist)))
              (push (json-parse-string line :object-type 'alist) records)))
          (forward-line 1))
        (nreverse records)))))

(defun agent-bench-yeah--usage (path)
  "Return what the run whose journal is at PATH cost, as a JSON alist."
  (let ((input 0)
        (output 0)
        (requests 0)
        (calls 0))
    (dolist (record (agent-bench-yeah--records path))
      (let ((type (alist-get 'type record)))
        (cond
         ((equal type "usage")
          (setq requests (1+ requests)
                input (+ input (or (alist-get 'input record) 0))
                output (+ output (or (alist-get 'output record) 0))))
         ((equal type "tool-end")
          (setq calls (1+ calls))))))
    (list (cons "input_tokens" input)
          (cons "output_tokens" output)
          (cons "tool_calls" calls)
          (cons "model_requests" requests))))

(defun agent-bench-yeah--provider-error (path)
  "Return the provider failure the journal at PATH names, or nil."
  (cl-find-if
   (lambda (record)
     (and (equal (alist-get 'type record) "error")
          (string-match-p
           "overloaded_error\\|rate_limit\\|rate limit\\|server_error\\|insufficient capacity\\|service unavailable\\|no available channel\\|http_code \"?5\\|connection\\|timed out\\|curl failed"
           (format "%s" (alist-get 'payload record)))))
   (agent-bench-yeah--records path)))

(defun agent-bench-yeah--write-adapter-json (artifacts alist)
  "Write ALIST as adapter.json into ARTIFACTS."
  (with-temp-file (expand-file-name "adapter.json" artifacts)
    (insert (json-encode alist))
    (insert "\n")))

(defun agent-bench-yeah-run ()
  "Run one Yeah turn from the environment of the stand."
  (let ((key (agent-bench-yeah--env "YEAH_TEST_KEY"))
        (workspace (agent-bench-yeah--env "AGENT_BENCH_WORKSPACE"))
        (prompt-file (agent-bench-yeah--env "AGENT_BENCH_PROMPT_FILE"))
        (artifacts (agent-bench-yeah--env "AGENT_BENCH_ARTIFACTS"))
        (prompt nil))
    (when (and prompt-file (file-exists-p prompt-file))
      (with-temp-buffer
        (insert-file-contents prompt-file)
        (setq prompt (buffer-substring-no-properties (point-min) (point-max)))))
    (cond
     ((or (null key) (null workspace) (null prompt-file) (null prompt)
          (null artifacts))
      (message "agent-bench-yeah: the environment of the stand is incomplete")
      (kill-emacs 2))
     (t
      (condition-case err
          (progn
            (require 'gptel)
            (require 'gptel-openai)
            (require 'yeah-control)
            (require 'yeah-gptel)
            (require 'yeah-session)
            (require 'yeah-turn)
            (let* ((host (or (agent-bench-yeah--env "YEAH_TEST_HOST")
                             "api.minimax.io"))
                   (model (or (agent-bench-yeah--env "AGENT_BENCH_MODEL")
                              (agent-bench-yeah--env "YEAH_TEST_MODEL")
                              "MiniMax-M3"))
                   (endpoint (or (agent-bench-yeah--env "YEAH_TEST_ENDPOINT")
                                 "/v1/chat/completions"))
                   (timeout (string-to-number
                             (or (getenv "AGENT_BENCH_TIMEOUT") "900")))
                   (backend (gptel-make-openai
                             "agent-bench"
                             :host host
                             :endpoint endpoint
                             :key key
                             :models (list (intern model))))
                   (session-root (expand-file-name "yeah-sessions/" artifacts))
                   (session (yeah-session-open
                             (format "agent-bench-%s"
                                     (getenv "AGENT_BENCH_TASK_ID"))
                             session-root))
                   (system (agent-bench-yeah--system workspace))
                   (control (yeah-control-new
                             session
                             (lambda (request callback)
                               (yeah-gptel-request
                                request callback
                                :backend backend
                                :model (intern model)
                                :system system
                                :tools (agent-bench-yeah--tool-objects)))
                             #'agent-bench-yeah--answerer
                             nil 3)))
              (yeah-control-ask control prompt)
              (let ((turn (yeah-control-active-turn control)))
                (unless turn
                  (error "the run did not start"))
                ;; The internal deadline is ninety seconds short of the
                ;; limit of the runner: the driver must finish, write its
                ;; adapter.json and leave with the right exit code before
                ;; the runner stops the process group.
                (let* ((state (agent-bench-yeah--wait
                               turn (max 60 (- timeout 90))))
                       (stalled (not (yeah-turn-done turn)))
                       (journal (plist-get session :path))
                       (provider-error
                        (or (agent-bench-yeah--provider-error journal)
                            (and stalled
                                 "the model request never returned before the deadline"))))
                  (agent-bench-yeah--write-adapter-json
                   artifacts
                   (append
                    (list (cons "agent" "yeah")
                          (cons "model" model)
                          (cons "turn_state"
                                (format "%s" (if stalled 'stalled state)))
                          (cons "session_path" (or journal :null))
                          (cons "usage"
                                (agent-bench-yeah--usage journal)))
                    (when provider-error
                      (list
                       (cons "provider_error"
                             (if (stringp provider-error)
                                 provider-error
                               (format "%s"
                                       (alist-get 'payload
                                                  provider-error))))))))
                  (message "agent-bench-yeah: the turn ended in %s"
                           (if stalled 'stalled state))
                  (kill-emacs (if provider-error 4 0))))))
        (error
         (message "agent-bench-yeah: the harness failed: %s"
                  (error-message-string err))
         (kill-emacs 1)))))))

;;; one-task.el ends here
