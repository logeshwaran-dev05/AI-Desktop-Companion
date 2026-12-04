
import re


DURATION_PATTERN = re.compile(
    r"(\d+)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?)",
    re.IGNORECASE
)


def extract_duration(text: str) -> int | None:
    """
    Extract duration from a command and return total seconds.

    Examples:
        "Open YouTube for 10 minutes" -> 600
        "Play Spotify for 1 hour" -> 3600
        "Play music for 30 seconds" -> 30
    """
    if not text or not isinstance(text, str):
        return None

    matches = DURATION_PATTERN.findall(text)

    if not matches:
        return None

    total_seconds = 0

    for value, unit in matches:
        value = int(value)
        unit = unit.lower()

        if unit.startswith(("second", "sec")):
            total_seconds += value
        elif unit.startswith(("minute", "min")):
            total_seconds += value * 60
        elif unit.startswith(("hour", "hr")):
            total_seconds += value * 3600

    return total_seconds if total_seconds > 0 else None
