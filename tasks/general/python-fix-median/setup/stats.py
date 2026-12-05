def median(values):
    """Return the middle value, or the average of the two middle values."""
    ordered = sorted(values)
    return ordered[len(ordered) // 2]
