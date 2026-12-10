"""Command / intent recognition.

Recognises: compose_email, send_email, read_email, reply_email, forward_email, delete_email,
search_email, cancel, confirm, reject, save_draft, modify_email, change_tone,
select_option, provide_information, help, unknown.

Classification is context-aware: the same words mean different things depending on the
conversation state (e.g. "send it" while awaiting confirmation is a confirmation).
Confirmation is matched only against whole, short utterances so unrelated speech that
merely contains "yes" is never treated as consent.
"""
from __future__ import annotations

import re

from processors.entity_extraction import COMPOSE_START, VERB_START, extract_ordinal, parse_modify
from utils.text_utils import normalize_spoken_emails, strip_fillers

INTENTS = [
    "compose_email", "send_email", "read_email", "reply_email", "forward_email", "delete_email", "search_email",
    "cancel", "confirm", "reject", "save_draft", "modify_email", "change_tone", "select_option",
    "provide_information", "help", "unknown",
]

CONFIRM_RE = re.compile(
    r"^(?:yes|yeah|yep|yup|ya|yea|sure|ok|okay|alright|all right|correct|right|affirmative|absolutely|definitely|"
    r"of course|confirm(?:ed)?|confirm (?:it|sending|send|the email|this|that)|go ahead|do it|please do|send it|send it now|"
    r"go for it|that's right|that is correct|sounds good|perfect|looks good|yes please)"
    r"(?:[\s,!.]+(?:please|send it|send|go ahead|do it|read it|confirm|now|thanks|thank you|sure|yes|it|"
    r"the email|sending|read|that|looks good|correct))*$",
    re.I,
)
REJECT_RE = re.compile(
    r"^(?:no|nope|nah|not now|not yet|no thanks|no thank you|don't|do not|negative|wait|hold on|hold it|"
    r"don't send(?: it)?|do not send(?: it)?|not really|skip|skip it|skip reading|no need|don't read(?: it)?|"
    r"no don't|i'm not sure|not sure)(?:[\s,!.]+(?:thanks|thank you|please|don't|not now|it|yet|reading|read|send|"
    r"it yet|no need|wait))*$",
    re.I,
)
CANCEL_RE = re.compile(
    r"^(?:cancel|abort|discard|scrap|forget(?: about)?|never ?mind|stop|quit|exit|delete the draft|throw (?:it|this) away)"
    r"(?:[\s,]+(?:it|that|this|everything|sending|the|this|email|message|draft|operation|whole|thing|please|now|send|all))*$",
    re.I,
)
HELP_RE = re.compile(r"^(?:help|what can (?:you|i) (?:do|say)|how does this work|show (?:me )?(?:the )?commands|commands)\b", re.I)
SAVE_DRAFT_RE = re.compile(
    r"^(?:save|store|keep)\s+(?:it|this|that|the email|this email|the message)?\s*(?:as|to|in)?\s*(?:a\s+|my\s+|the\s+)?drafts?\b|"
    r"^save\s+(?:it|this|the email|this email|the message)(?:\s+for\s+later)?$|^save\s+draft$",
    re.I,
)
TONE_RE = re.compile(
    r"^(?:make|rewrite|change|rephrase|turn|write)\s+(?:it|this|that|the email|the message|the body|my email)?\s*"
    r"(?:sound\s+|to\s+be\s+|in\s+a\s+|into\s+a\s+)?(?:more\s+|less\s+|a\s+bit\s+more\s+|a\s+little\s+)?"
    r"(?:professional|formal|friendly|casual|polite|concise|shorter|short|brief|warmer|warm|informal|urgent)\b",
    re.I,
)
READ_RE = re.compile(
    r"^(?:read|play|speak|repeat|recite|say)\b(?:\s+(?:out|back|aloud|it|that|this|the|my|me|again|out loud))*"
    r"|^what does (?:it|the email|my email|the draft) say|^(?:read|go through) (?:my )?(?:inbox|emails|messages)"
    r"|^(?:do i have|are there) any (?:new|unread) (?:emails|messages)",
    re.I,
)
SEARCH_RE = re.compile(r"^(?:search|find|look\s+for|look\s+up|show(?:\s+me)?\s+(?:all\s+)?(?:e-?mails?|messages?)|filter)\b", re.I)
REPLY_RE = re.compile(r"^(?:reply|respond|answer|write back)\b", re.I)
FORWARD_RE = re.compile(r"^forward\b", re.I)
DELETE_RE = re.compile(r"^(?:delete|trash|bin|remove)\s+(?:this|that|the|my)?\s*(?:last|latest|recent|newest)?\s*(?:e-?mail|message|mail|it)\b", re.I)
BARE_SEND_RE = re.compile(
    r"^(?:send|send it|send it now|send this|send that|send the (?:e-?mail|message|mail|draft)|send (?:this|my) (?:e-?mail|message)|"
    r"(?:ok|okay|now)\s+send(?: it)?)(?:\s+(?:now|please))?$",
    re.I,
)


def _clean(text: str) -> str:
    return strip_fillers(normalize_spoken_emails(text or "")).strip(" .!?,").strip()


def classify(text: str, context: dict | None = None) -> tuple[str, float]:
    """Returns (intent, confidence)."""
    context = context or {}
    state = (context.get("state") or "IDLE").upper()
    pending = context.get("pending")
    has_draft = bool(context.get("has_draft"))
    t = _clean(text)
    low = t.lower()
    if not low:
        return "unknown", 0.0

    if pending == "select_contact":
        if CANCEL_RE.match(low):
            return "cancel", 0.95
        if REJECT_RE.match(low):
            return "reject", 0.9
        if extract_ordinal(low) is not None:
            return "select_option", 0.95
        if not COMPOSE_START.match(t) and not VERB_START.match(t):
            return "select_option", 0.7

    if CANCEL_RE.match(low) or re.match(r"^cancel\b", low):
        return "cancel", 0.97
    if BARE_SEND_RE.match(low):
        if state == "AWAITING_CONFIRMATION":
            return "confirm", 0.9
        return "send_email", 0.9
    if CONFIRM_RE.match(low):
        return "confirm", 0.95
    if REJECT_RE.match(low):
        return "reject", 0.93
    if HELP_RE.match(low):
        return "help", 0.9
    if SAVE_DRAFT_RE.match(low):
        return "save_draft", 0.92
    if TONE_RE.match(low):
        return "change_tone", 0.9
    if DELETE_RE.match(low) and not re.search(r"\bfrom\s+(?:the\s+)?(?:cc|bcc|recipients?)\b", low):
        return "delete_email", 0.88
    if parse_modify(t)["field"]:
        return "modify_email", 0.9
    if READ_RE.match(low):
        return "read_email", 0.9
    if SEARCH_RE.match(low):
        return "search_email", 0.88
    if REPLY_RE.match(low):
        return "reply_email", 0.88
    if FORWARD_RE.match(low):
        return "forward_email", 0.88
    if COMPOSE_START.match(t):
        return ("send_email" if re.match(r"^send\b", low) else "compose_email"), 0.9
    if VERB_START.match(t) and len(low.split()) >= 2:
        return "compose_email", 0.82

    if pending in {"recipient", "recipient_email", "message", "subject"}:
        return "provide_information", 0.75
    if pending == "read_offer" and re.match(r"^(?:read(?: it)?|go on|please read)$", low):
        return "confirm", 0.8
    return "unknown", 0.3
