
import re


WORD_NUMBERS = {
    "a": 1,
    "an": 1,
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
    "nineteen": 19,
    "twenty": 20,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
    "sixty": 60,
    "ninety": 90,
}

_NUMBER_TOKEN_RE = (
    r"(?:"
    r"\d+"
    r"|(?:twenty|thirty|forty|fifty|sixty)[\s-]+(?:one|two|three|four|five|six|seven|eight|nine)"
    r"|half\s+(?:an?|1)"
    r"|a|an|zero|one|two|three|four|five|six|seven|eight|nine|ten"
    r"|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen"
    r"|twenty|thirty|forty|fifty|sixty|ninety"
    r")"
)
_UNIT_RE = r"(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)"

DURATION_PATTERN = re.compile(
    rf"\b({_NUMBER_TOKEN_RE})\s*({_UNIT_RE})\b",
    re.IGNORECASE,
)

TRAILING_DURATION_PATTERN = re.compile(
    rf"\s+(?:for\s+)?{_NUMBER_TOKEN_RE}\s*{_UNIT_RE}(?:\s+(?:and\s+)?{_NUMBER_TOKEN_RE}\s*{_UNIT_RE})*\s*[?.!]*$",
    re.IGNORECASE,
)


def _parse_number_token(token: str) -> float | None:
    clean = re.sub(r"\s+", " ", (token or "").strip().lower())
    if not clean:
        return None
    if clean.isdigit():
        return float(int(clean))
    if clean.startswith("half "):
        return 0.5
    if clean in WORD_NUMBERS:
        return float(WORD_NUMBERS[clean])
    parts = re.split(r"[\s-]+", clean)
    if len(parts) == 2 and parts[0] in WORD_NUMBERS and parts[1] in WORD_NUMBERS:
        return float(WORD_NUMBERS[parts[0]] + WORD_NUMBERS[parts[1]])
    return None


def extract_duration(text: str) -> int | None:
    """
    Extract duration from a command and return total seconds.

    Supports both digits and spoken English number words:
        "Open YouTube for 10 minutes" -> 600
        "Play yt shorts for ten min" -> 600
        "Play Spotify for 1 hour" -> 3600
        "Play reels for half an hour" -> 1800
    """
    if not text or not isinstance(text, str):
        return None

    matches = DURATION_PATTERN.findall(text)

    if not matches:
        return None

    total_seconds = 0.0

    for raw_value, unit in matches:
        value = _parse_number_token(raw_value)
        if value is None:
            continue
        unit = unit.lower()

        if unit.startswith(("second", "sec")):
            total_seconds += value
        elif unit.startswith(("minute", "min")):
            total_seconds += value * 60
        elif unit.startswith(("hour", "hr")):
            total_seconds += value * 3600

    rounded = int(round(total_seconds))
    return rounded if rounded > 0 else None


def strip_duration_phrase(text: str) -> str:
    """Remove a trailing duration clause such as 'for 10 min' or 'for ten minutes'."""
    if not text or not isinstance(text, str):
        return ""
    return TRAILING_DURATION_PATTERN.sub("", text).strip()
