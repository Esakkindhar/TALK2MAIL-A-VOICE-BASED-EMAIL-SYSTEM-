"""Semantic processing: turns reported speech into a direct message, suggests subjects,
and generates / rewrites structured email bodies in a requested tone.

Depends only on utils.text_utils (no imports from the other processors).
"""
from __future__ import annotations

import re

from utils.text_utils import (
    contract,
    expand_contractions,
    formalize_words,
    lower_first,
    normalize_spaces,
    sentence_case,
    title_case,
)

TONES = {"neutral", "professional", "friendly", "concise", "urgent"}
GREETINGS = {
    "neutral": "Hi {name},", "professional": "Dear {name},", "friendly": "Hi {name}!",
    "concise": "Hi {name},", "urgent": "Hi {name},",
}
ANON_GREETINGS = {"neutral": "Hello,", "professional": "Hello,", "friendly": "Hi there!", "concise": "Hello,", "urgent": "Hello,"}
CLOSINGS = {"neutral": "Best regards,", "professional": "Kind regards,", "friendly": "Cheers,", "concise": "Thanks,", "urgent": "Thank you,"}
STATEMENT_PREFIX = {
    "neutral": "I wanted to let you know that ",
    "professional": "I am writing to inform you that ",
    "friendly": "Just a quick note to let you know that ",
    "concise": "",
    "urgent": "",
}
_BOILERPLATE = [
    r"I hope (?:this|my) (?:email|message) finds you well\.?",
    r"I hope you(?:'re| are) (?:doing )?well\.?",
    r"Please let me know if you have any questions\.?",
    r"Please treat this as urgent\.?",
    r"Let me know if you have any questions\.?",
]
_PREFIXES = [
    r"^I wanted to let you know that\s+",
    r"^I am writing to inform you that\s+",
    r"^I'm writing to let you know that\s+",
    r"^Just a quick note to let you know that\s+",
    r"^This is to inform you that\s+",
]
_NO_PREFIX_START = re.compile(
    r"^(?:could|can|would|will|please|thank|thanks|this is|i would like|i'd like|i hope|hope|hi|hello|dear|"
    r"congratulations|happy|sorry|apologies|just|i wanted|i am writing|reminder|do you|are you|did you|have you|what|when|where|why|how)\b",
    re.I,
)


# ───────────────────────────── reported → direct speech ─────────────────────────────

_VERB_AGREEMENT = {
    "is": "are", "was": "were", "has": "have", "does": "do", "doesn't": "don't", "needs": "need", "wants": "want",
    "should": "should", "can": "can", "will": "will", "gets": "get", "knows": "know", "says": "say",
    "isn't": "aren't", "wasn't": "weren't", "hasn't": "haven't", "likes": "like", "makes": "make",
}


def _second_person(text: str) -> str:
    """Rewrites third-person references to the recipient (he/she/him/her/his) as 'you/your'."""
    text = re.sub(r"\b(he|she)\b(?:'s)?", lambda m: "you", text, flags=re.I)
    text = re.sub(r"\bhim\b", "you", text, flags=re.I)
    text = re.sub(r"\bhis\b", "your", text, flags=re.I)
    text = re.sub(r"\bher\b(?=\s+(?:[a-z]+)\b)(?!\s+(?:to|for|about|at|on|in|with|by|that|and|or|know)\b)", "your", text, flags=re.I)
    text = re.sub(r"\bher\b", "you", text, flags=re.I)
    text = re.sub(r"\bhimself\b|\bherself\b", "yourself", text, flags=re.I)
    text = re.sub(
        r"\byou\s+(" + "|".join(re.escape(k) for k in _VERB_AGREEMENT) + r")\b",
        lambda m: "you " + _VERB_AGREEMENT[m.group(1).lower()],
        text,
        flags=re.I,
    )
    return text


def to_direct_message(raw: str | None, verb: str | None = None, connector: str | None = None) -> str | None:
    """'that he should submit the report' (verb tell) -> 'You should submit the report.'"""
    if not raw:
        return None
    text = normalize_spaces(raw).strip(" ,;:")
    text = re.sub(r"^(?:that|saying|say)\s+", "", text, flags=re.I)
    text = re.sub(r"\s+(?:please|thanks|thank you)$", "", text, flags=re.I)
    if not text:
        return None
    verb = (verb or "").lower()

    if verb in {"ask", "request"}:
        m = re.match(r"^(?:to|for)\s+(.+)$", text, re.I)
        if m:
            return sentence_case("Could you please " + _second_person(m.group(1)).rstrip(".?") + "?")
        m = re.match(r"^(whether|if)\s+(.+)$", text, re.I)
        if m:
            return sentence_case("Could you let me know " + m.group(1).lower() + " " + _second_person(m.group(2)).rstrip(".?") + "?")
        if re.match(r"^(?:about|regarding)\s+", text, re.I):
            return sentence_case("I wanted to ask you " + text)
    if verb == "remind":
        m = re.match(r"^(to|about|that)\s+(.+)$", text, re.I)
        if m and m.group(1).lower() in {"to", "about"}:
            return sentence_case(f"This is a friendly reminder {m.group(1).lower()} {_second_person(m.group(2))}")
        if connector in {"about", "regarding"}:
            return sentence_case(f"This is a friendly reminder about {_second_person(text)}")
        return sentence_case("Just a reminder that " + lower_first(_second_person(text)))
    if verb == "thank":
        m = re.match(r"^for\s+(.+)$", text, re.I)
        return sentence_case("Thank you for " + _second_person(m.group(1) if m else text))
    if verb == "invite":
        m = re.match(r"^(?:to|for)\s+(.+)$", text, re.I)
        return sentence_case("I would like to invite you to " + (m.group(1) if m else text))
    if verb == "congratulate":
        m = re.match(r"^(?:on|for)\s+(.+)$", text, re.I)
        return sentence_case("Congratulations on " + _second_person(m.group(1) if m else text))
    return sentence_case(_second_person(text))


# ───────────────────────────── subject suggestion ─────────────────────────────

_SUBJECT_RULES = [
    (r"\bmeeting\b.*\b(postpone|postponed|delay|delayed|push(?:ed)? back)\b|\b(postpone|postponed)\b.*\bmeeting\b", "Meeting Postponement"),
    (r"\bmeeting\b.*\b(reschedul\w*|moved|shifted)\b|\breschedul\w*\b.*\bmeeting\b", "Meeting Rescheduled"),
    (r"\bmeeting\b.*\b(cancel\w*|called off)\b|\bcancel\w*\b.*\bmeeting\b", "Meeting Cancelled"),
    (r"\battend\w*\b.*\bmeeting\b|\bmeeting\b.*\battend\w*\b", "Meeting Attendance"),
    (r"\bproject\b.*\b(complet\w*|finish\w*|done)\b.*\breport\b|\b(complet\w*|finish\w*)\b.*\bproject\b.*\breport\b", "Project Completion and Report Submission"),
    (r"\bproject\b.*\b(complet\w*|finish\w*|done|wrapped up)\b|\b(complet\w*|finish\w*)\b.*\bproject\b", "Project Completion"),
    (r"\breport\b.*\b(submit\w*|send|share|deliver\w*)\b|\b(submit\w*|send)\b.*\breport\b", "Report Submission"),
    (r"\b(invoice|payment|paid|pay)\b", "Payment Update"),
    (r"\b(sick|leave|day off|time off|vacation|holiday)\b", "Leave Request"),
    (r"\bdeadline\b", "Deadline Update"),
    (r"\b(interview)\b", "Interview"),
    (r"\b(invite|invitation)\b", "Invitation"),
    (r"\b(thank|thanks|grateful|appreciate)\b", "Thank You"),
    (r"\b(remind|reminder)\b", "Reminder"),
    (r"\b(congratulat\w*)\b", "Congratulations"),
    (r"\b(sorry|apolog\w*)\b", "Apology"),
    (r"\bmeeting\b", "Meeting Update"),
    (r"\b(late|delay\w*|running behind)\b", "Delay Notice"),
    (r"\b(document|file|attachment|attached)\b", "Documents"),
]
_STOP = set(
    "a an the i you we they he she it to of and or for on in at by with from is are was were be been will would can could "
    "should please just that this these those my your our their me us them about have has had do does did not so as "
    "let know want wanted tell told say said also very really some any all there here then than into up out over "
    "yes no ok okay hi hello dear thanks thank regards today tomorrow".split()
)


def suggest_subject(message: str | None, topic: str | None = None) -> str | None:
    if topic:
        t = re.sub(r"^(?:the|a|an|my|our|your)\s+", "", normalize_spaces(topic), flags=re.I)
        return title_case(t)[:120] if t else None
    if not message:
        return None
    low = message.lower()
    for pattern, subject in _SUBJECT_RULES:
        if re.search(pattern, low):
            return subject
    if message.strip().endswith("?"):
        return "Quick Question"
    words = [w for w in re.findall(r"[A-Za-z][A-Za-z'\-]*", message) if w.lower() not in _STOP and len(w) > 2]
    if not words:
        return "Quick Note"
    return title_case(" ".join(words[:4]))[:120]


# ───────────────────────────── body generation ─────────────────────────────

def _split_paragraphs(text: str) -> list[str]:
    return [p.strip() for p in re.split(r"\n\s*\n", text or "") if p.strip()]


def _apply_tone_to_text(text: str, tone: str) -> str:
    if tone == "professional":
        text = formalize_words(expand_contractions(text))
    elif tone == "friendly":
        text = contract(text)
    elif tone == "concise":
        text = re.sub(r"\b(?:just|really|basically|actually|very|quite|simply)\s+", "", text, flags=re.I)
        text = re.sub(r"\bI wanted to let you know that\s+", "", text, flags=re.I)
        text = re.sub(r"\bin order to\b", "to", text, flags=re.I)
    return text


def compose_body(message: str, tone: str = "neutral", sender_name: str = "", recipient_name: str = "") -> str:
    """Builds a complete email: greeting, framed message, optional pleasantries, closing, signature."""
    tone = tone if tone in TONES else "neutral"
    paragraphs = _split_paragraphs(message) or [message.strip()]
    first = sentence_case(paragraphs[0])
    prefix = STATEMENT_PREFIX[tone]
    if prefix and not _NO_PREFIX_START.match(first) and not first.endswith("?"):
        first = prefix + lower_first(first)
    paragraphs[0] = first
    paragraphs = [_apply_tone_to_text(sentence_case(p), tone) for p in paragraphs]

    name = (recipient_name or "").strip()
    greeting = GREETINGS[tone].format(name=name) if name else ANON_GREETINGS[tone]
    parts = [greeting]
    if tone == "professional":
        parts.append("I hope this email finds you well.")
    if tone == "urgent":
        paragraphs.insert(0, "Please treat this as urgent.")
    parts.extend(paragraphs)
    if tone == "professional":
        parts.append("Please let me know if you have any questions.")
    closing = CLOSINGS[tone]
    parts.append(f"{closing}\n{sender_name.strip()}" if sender_name and sender_name.strip() else closing.rstrip(","))
    return "\n\n".join(parts)


_GREETING_LINE = re.compile(r"^(?:hi|hello|hey|dear|good\s+(?:morning|afternoon|evening)|greetings)\b[^\n]*[,!:]?\s*$", re.I)
_CLOSING_LINE = re.compile(
    r"^(?:best(?:\s+regards)?|kind\s+regards|warm\s+regards|regards|cheers|thanks|thank\s+you|sincerely|yours(?:\s+\w+)?|"
    r"many\s+thanks|best\s+wishes|take\s+care)[,!.]?\s*$",
    re.I,
)


def extract_core(body: str) -> str:
    """Strips greeting, boilerplate, closing and signature, leaving the message paragraphs."""
    lines = (body or "").strip().splitlines()
    while lines and not lines[0].strip():
        lines.pop(0)
    if lines and _GREETING_LINE.match(lines[0].strip()):
        lines.pop(0)
    for i in range(len(lines) - 1, -1, -1):
        if _CLOSING_LINE.match(lines[i].strip()):
            lines = lines[:i]
            break
    core = "\n".join(lines).strip()
    for pattern in _BOILERPLATE:
        core = re.sub(pattern, "", core, flags=re.I)
    paragraphs = []
    for p in _split_paragraphs(core):
        for pre in _PREFIXES:
            p = re.sub(pre, "", p, flags=re.I)
        p = p.strip()
        if p:
            paragraphs.append(p[0].upper() + p[1:])
    return "\n\n".join(paragraphs)


def rewrite_body(body: str, tone: str, sender_name: str = "", recipient_name: str = "") -> str:
    core = extract_core(body)
    if not core:
        raise ValueError("The email body has no content to rewrite")
    return compose_body(core, tone, sender_name, recipient_name)
