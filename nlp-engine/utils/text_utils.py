"""Shared text helpers. This module has no dependencies on other project modules."""
from __future__ import annotations

import re

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")

FILLER_PREFIX_RE = re.compile(
    r"^(?:(?:hey|hi|ok|okay)\s+voice\s?mail[,!.]?\s*|voice\s?mail[,!.]?\s*|please\s+|kindly\s+|"
    r"(?:can|could|would|will)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like|'d\s+like)\s+(?:you\s+)?to\s+|"
    r"i'd\s+like\s+to\s+|go\s+ahead\s+and\s+|let's\s+|lets\s+|just\s+)+",
    re.IGNORECASE,
)

PRONOUNS = {"him", "her", "them", "me", "us", "it", "he", "she", "they", "you", "everyone", "someone", "somebody"}
DETERMINERS = {"the", "a", "an", "my", "our", "your", "this", "that", "mr", "mrs", "ms", "dr", "mr.", "mrs.", "ms.", "dr."}

_TLDS = r"(?:com|in|org|net|edu|gov|co|io|ai|dev|uk|us|info|biz|me|app|tech|ac|co\s+dot\s+in|co\s+dot\s+uk)"
_SPOKEN_EMAIL_RE = re.compile(
    r"\b([a-z0-9]+(?:\s+(?:dot|underscore|dash|hyphen|period)\s+[a-z0-9]+)*)\s+"
    r"(?:at\s+the\s+rate(?:\s+of)?|at)\s+"
    r"(?:([a-z0-9\-]+(?:\s+dot\s+[a-z0-9\-]+)*\s+dot\s+" + _TLDS + r")"
    # Browsers often write the domain with literal dots ("gmail.com") even when the user said "dot".
    r"|([a-z0-9\-]+(?:\.[a-z0-9\-]+)*\.(?:com|in|org|net|edu|gov|co|io|ai|dev|uk|us|info|biz|me|app|tech|ac)))\b",
    re.IGNORECASE,
)

CONTRACTIONS = {
    "can't": "cannot", "won't": "will not", "don't": "do not", "doesn't": "does not", "didn't": "did not",
    "isn't": "is not", "aren't": "are not", "wasn't": "was not", "weren't": "were not", "haven't": "have not",
    "hasn't": "has not", "hadn't": "had not", "shouldn't": "should not", "wouldn't": "would not",
    "couldn't": "could not", "i'm": "I am", "i've": "I have", "i'll": "I will", "i'd": "I would",
    "you're": "you are", "you'll": "you will", "you've": "you have", "we're": "we are", "we'll": "we will",
    "we've": "we have", "they're": "they are", "they'll": "they will", "it's": "it is", "that's": "that is",
    "there's": "there is", "let's": "let us", "what's": "what is",
}
CASUAL_WORDS = {
    r"\bhey\b": "hello", r"\bthanks\b": "thank you", r"\bthx\b": "thank you", r"\bgonna\b": "going to",
    r"\bwanna\b": "want to", r"\bgotta\b": "have to", r"\basap\b": "as soon as possible", r"\bfyi\b": "for your information",
    r"\bkinda\b": "somewhat", r"\byeah\b": "yes", r"\bok\b": "okay", r"\bbtw\b": "by the way", r"\bpls\b": "please",
    r"\bplz\b": "please", r"\bu\b": "you", r"\bur\b": "your",
}


def normalize_spaces(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def strip_fillers(text: str) -> str:
    """Removes wake phrases and politeness prefixes ("please", "can you") from a command."""
    return FILLER_PREFIX_RE.sub("", normalize_spaces(text)).strip()


_DIGIT_WORDS = {"zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
                "six": "6", "seven": "7", "eight": "8", "nine": "9"}
_MULTIPLIERS = {"double": 2, "triple": 3}
_EMAIL_CONTEXT_RE = re.compile(r"\bat\b.*(?:\bdot\b|\.[a-z]{2,})|@", re.IGNORECASE)
# A stray "@" typed by the speech engine ("r a h u l @ gmail.com", "r a h u l@gmail.com") means "at".
# Fully typed addresses ("rahul.s+x@gmail.com") are left alone: only a spaced "@" or one after a single letter.
_AT_SIGN_RE = re.compile(r"(?<=\b[A-Za-z0-9])\s*@\s*|\s+@\s+")


def _spelled_unit(token: str) -> str | None:
    """Returns the character a spelled token stands for ('a' -> 'a', 'seven' -> '7'), else None."""
    t = token.strip(".,;:!?\"'").lower()
    if len(t) == 1 and t.isalnum():
        return t
    return _DIGIT_WORDS.get(t)


def collapse_spelled_letters(text: str) -> str:
    """Joins letter-by-letter spelling: 'r a h u l' -> 'rahul', 'a b double l' -> 'abll',
    'r-a-h-u-l' -> 'rahul'. Only runs when the text looks like a spoken address (has 'at' and 'dot')."""
    if not text or not _EMAIL_CONTEXT_RE.search(text):
        return text
    text = re.sub(r"\b(?:[A-Za-z0-9][-.]){2,}[A-Za-z0-9]\b", lambda m: re.sub(r"[-.]", "", m.group(0)), text)
    tokens = text.split()
    out: list[str] = []
    run: list[str] = []

    def flush() -> None:
        if len(run) >= 2:
            out.append("".join(run))
        else:
            out.extend(run)
        run.clear()

    i = 0
    while i < len(tokens):
        tok = tokens[i]
        mult = _MULTIPLIERS.get(tok.lower())
        if mult and i + 1 < len(tokens) and _spelled_unit(tokens[i + 1]):
            run.append(_spelled_unit(tokens[i + 1]) * mult)
            i += 2
            continue
        unit = _spelled_unit(tok)
        # Spoken digit words alone ("one") are only digits inside a run of spelled characters.
        if unit and (len(tok.strip(".,;:!?\"'")) == 1 or run):
            run.append(unit)
        else:
            if run and unit is None:
                flush()
            elif run:
                flush()
            out.append(tok)
        i += 1
    flush()
    return " ".join(out)


def normalize_spoken_emails(text: str) -> str:
    """'rahul dot sharma at example dot com' -> 'rahul.sharma@example.com'.
    Also accepts spelling: 'r a h u l at g m a i l dot com'."""
    text = _AT_SIGN_RE.sub(" at ", text or "")
    text = collapse_spelled_letters(text)

    def repl(m: re.Match) -> str:
        local = re.sub(r"\s+(?:dot|period)\s+", ".", m.group(1), flags=re.I)
        local = re.sub(r"\s+underscore\s+", "_", local, flags=re.I)
        local = re.sub(r"\s+(?:dash|hyphen)\s+", "-", local, flags=re.I)
        domain = re.sub(r"\s+dot\s+", ".", m.group(2) or m.group(3), flags=re.I)
        return f"{local}@{domain}".lower().replace(" ", "")

    return _SPOKEN_EMAIL_RE.sub(repl, text)


def find_emails(text: str) -> list[str]:
    seen: list[str] = []
    for e in EMAIL_RE.findall(text or ""):
        e = e.strip(".").lower()
        if e not in seen:
            seen.append(e)
    return seen


def is_email(value: str) -> bool:
    return bool(value) and EMAIL_RE.fullmatch(value.strip()) is not None


def clean_name(raw: str) -> str | None:
    """Turns a captured recipient phrase into a display name, or None for pronouns/noise."""
    words = [w for w in re.split(r"\s+", (raw or "").strip(" ,.;:!?\"'")) if w]
    while words and words[0].lower() in DETERMINERS:
        words.pop(0)
    if not words or len(words) > 4:
        return None
    if all(w.lower() in PRONOUNS for w in words):
        return None
    if any(w.lower() in PRONOUNS for w in words) and len(words) == 1:
        return None
    if not all(re.fullmatch(r"[A-Za-z][A-Za-z.'\-]*", w) for w in words):
        return None
    return " ".join(w if any(c.isupper() for c in w[1:]) else w[:1].upper() + w[1:] for w in words)


def sentence_case(text: str) -> str:
    text = normalize_spaces(text).strip(" ,;:")
    if not text:
        return text
    text = text[0].upper() + text[1:]
    text = re.sub(r"\bi\b", "I", text)
    if text[-1] not in ".!?":
        text += "?" if re.match(r"^(could|can|would|will|do|does|did|is|are|when|what|where|why|how|who|should|shall|may)\b", text, re.I) else "."
    return text


_COMMON_START = {
    "the", "a", "an", "we", "my", "our", "this", "that", "these", "those", "it", "there", "everything", "all",
    "your", "you", "today", "tomorrow", "yesterday", "next", "last", "both", "some", "none", "no", "each",
}


def lower_first(text: str) -> str:
    """Lower-cases the first letter only for common sentence starters, never for 'I' or names."""
    if not text:
        return text
    first = text.split(" ", 1)[0]
    if first.lower().strip(",.") in _COMMON_START:
        return text[0].lower() + text[1:]
    return text


def expand_contractions(text: str) -> str:
    def repl(m: re.Match) -> str:
        word = m.group(0)
        out = CONTRACTIONS.get(word.lower().replace("’", "'"), word)
        if word[0].isupper() and out[0].islower():
            out = out[0].upper() + out[1:]
        return out

    return re.sub(r"\b[A-Za-z]+['’][a-z]+\b", repl, text)


def formalize_words(text: str) -> str:
    for pattern, replacement in CASUAL_WORDS.items():
        text = re.sub(pattern, lambda m, r=replacement: r.capitalize() if m.group(0)[0].isupper() else r, text, flags=re.I)
    return text


def contract(text: str) -> str:
    pairs = [("I am", "I'm"), ("I will", "I'll"), ("I have", "I've"), ("do not", "don't"), ("does not", "doesn't"),
             ("cannot", "can't"), ("will not", "won't"), ("it is", "it's"), ("that is", "that's"), ("we are", "we're")]
    for full, short in pairs:
        text = re.sub(rf"\b{full}\b", short, text)
        text = re.sub(rf"\b{full.capitalize()}\b", short.capitalize() if short[0].islower() else short, text)
    return text


def title_case(text: str) -> str:
    small = {"a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "at", "by", "with", "from"}
    words = normalize_spaces(text).strip(" .,!?;:").split(" ")
    out = []
    for i, w in enumerate(words):
        if not w:
            continue
        if i > 0 and w.lower() in small:
            out.append(w.lower())
        elif w.isupper() and len(w) > 1:
            out.append(w)
        else:
            out.append(w[:1].upper() + w[1:].lower())
    return " ".join(out)
