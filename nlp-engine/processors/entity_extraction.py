"""Entity extraction: recipients, CC/BCC, subject, message clause, dates, times, tone and more.

Dependency direction: utils.text_utils  <-  entity_extraction  <-  semantic_processor / services.
This module never imports the command or semantic processors.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta

from utils.text_utils import (
    clean_name,
    find_emails,
    is_email,
    normalize_spaces,
    normalize_spoken_emails,
    strip_fillers,
)

# Words that end the "recipient" part of a command and start the message / topic.
CONNECTOR_RE = (
    r"(?:saying\s+that|saying|that|explaining\s+that|explaining|to\s+say\s+that|to\s+say|and\s+say\s+that|and\s+say|"
    r"and\s+tell\s+(?:him|her|them)\s+(?:that\s+)?|telling\s+(?:him|her|them)\s+(?:that\s+)?|and\s+let\s+(?:him|her|them)\s+know\s+(?:that\s+)?|"
    r"and\s+mention\s+(?:that\s+)?|mentioning\s+(?:that\s+)?|informing\s+(?:him|her|them\s+)?(?:that\s+)?|about|regarding|re|"
    r"with\s+(?:the\s+)?subject|subject|asking\s+(?:him|her|them\s+)?(?:to|whether|if)|know\s+that|know|"
    r"to|whether|if|for)"
)

TONE_WORDS = {
    "professional": "professional", "formal": "professional", "polite": "professional", "business": "professional",
    "friendly": "friendly", "casual": "friendly", "warm": "friendly", "informal": "friendly", "warmer": "friendly",
    "concise": "concise", "short": "concise", "shorter": "concise", "brief": "concise", "briefer": "concise",
    "urgent": "urgent",
}

ORDINALS = {
    "first": 1, "1st": 1, "one": 1, "1": 1, "second": 2, "2nd": 2, "two": 2, "2": 2, "third": 3, "3rd": 3,
    "three": 3, "3": 3, "fourth": 4, "4th": 4, "four": 4, "4": 4, "fifth": 5, "5th": 5, "five": 5, "5": 5,
    "sixth": 6, "6th": 6, "six": 6, "6": 6, "last": -1,
}

WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
          "november", "december"]


# ───────────────────────────── generic entities ─────────────────────────────

def extract_tone(text: str) -> str | None:
    for word in re.findall(r"[a-z]+", text.lower()):
        if word in TONE_WORDS:
            return TONE_WORDS[word]
    return None


def extract_ordinal(text: str) -> int | None:
    t = text.lower()
    m = re.search(r"\b(?:number|option|choice|contact|no\.?)\s*(\w+)\b", t)
    if m and m.group(1) in ORDINALS:
        return ORDINALS[m.group(1)]
    m = re.search(r"\b(?:the\s+)?(first|second|third|fourth|fifth|sixth|last|1st|2nd|3rd|4th|5th|6th)\b(?:\s+one)?", t)
    if m:
        return ORDINALS[m.group(1)]
    m = re.fullmatch(r"\s*(?:the\s+)?(one|two|three|four|five|six|[1-6])\s*\.?\s*", t)
    if m:
        return ORDINALS[m.group(1)]
    return None


def extract_datetime(text: str, now: datetime | None = None) -> dict:
    """Resolves common relative and absolute date / time expressions."""
    now = now or datetime.now()
    t = text.lower()
    result: dict = {"date": None, "date_text": None, "time": None, "time_text": None}

    date = None
    m = re.search(r"\b(day after tomorrow|tomorrow|today|tonight|yesterday|next week|next month)\b", t)
    if m:
        word = m.group(1)
        result["date_text"] = word
        date = {
            "today": now, "tonight": now, "tomorrow": now + timedelta(days=1), "yesterday": now - timedelta(days=1),
            "day after tomorrow": now + timedelta(days=2), "next week": now + timedelta(days=7),
            "next month": now + timedelta(days=30),
        }[word]
    if date is None:
        m = re.search(r"\b(?:(next|this|on|by|until|till)\s+)?(" + "|".join(WEEKDAYS) + r")\b", t)
        if m:
            target = WEEKDAYS.index(m.group(2))
            delta = (target - now.weekday()) % 7
            if delta == 0 or m.group(1) == "next":
                delta = delta or 7
            date = now + timedelta(days=delta)
            result["date_text"] = m.group(0).strip()
    if date is None:
        m = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?(" + "|".join(MONTHS) + r")\b", t) or re.search(
            r"\b(" + "|".join(MONTHS) + r")\s+(\d{1,2})(?:st|nd|rd|th)?\b", t
        )
        if m:
            a, b = m.group(1), m.group(2)
            day, month_name = (int(a), b) if a.isdigit() else (int(b), a)
            month = MONTHS.index(month_name) + 1
            try:
                candidate = datetime(now.year, month, day)
                if candidate.date() < now.date():
                    candidate = datetime(now.year + 1, month, day)
                date = candidate
                result["date_text"] = m.group(0)
            except ValueError:
                pass
    if date is not None:
        result["date"] = date.strftime("%Y-%m-%d")

    m = re.search(r"\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)", t) or re.search(
        r"\bat\s+(\d{1,2}):(\d{2})\b", t
    )
    if m:
        hour = int(m.group(1))
        minute = int(m.group(2) or 0)
        suffix = (m.group(3) or "").replace(".", "") if m.lastindex and m.lastindex >= 3 else ""
        if suffix == "pm" and hour < 12:
            hour += 12
        if suffix == "am" and hour == 12:
            hour = 0
        if 0 <= hour < 24 and 0 <= minute < 60:
            result["time"] = f"{hour:02d}:{minute:02d}"
            result["time_text"] = m.group(0).strip()
    elif re.search(r"\b(noon|midday)\b", t):
        result["time"], result["time_text"] = "12:00", "noon"
    elif re.search(r"\bmidnight\b", t):
        result["time"], result["time_text"] = "00:00", "midnight"
    return result


def extract_important(text: str) -> list[dict]:
    """Highlights entities a user may care about: emails, money, percentages, numbers, dates."""
    items: list[dict] = []
    for e in find_emails(text):
        items.append({"type": "email", "value": e})
    for m in re.finditer(r"(?:₹|rs\.?|inr|\$|usd|€|£)\s?\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?\s?(?:rupees|dollars|euros)", text, re.I):
        items.append({"type": "money", "value": m.group(0).strip()})
    for m in re.finditer(r"\b\d+(?:\.\d+)?\s?%", text):
        items.append({"type": "percentage", "value": m.group(0)})
    dt = extract_datetime(text)
    if dt["date_text"]:
        items.append({"type": "date", "value": dt["date"], "text": dt["date_text"]})
    if dt["time_text"]:
        items.append({"type": "time", "value": dt["time"], "text": dt["time_text"]})
    return items


# ───────────────────────────── recipients ─────────────────────────────

def split_recipients(segment: str) -> list[dict]:
    """'Rahul and priya@x.com, Alex' -> [{name: Rahul}, {email: priya@x.com}, {name: Alex}]"""
    segment = normalize_spoken_emails(segment or "")
    out: list[dict] = []
    for part in re.split(r"\s*(?:,|;|\band\b|\b&\b|\bplus\b)\s*", segment):
        part = part.strip(" .!?")
        if not part:
            continue
        emails = find_emails(part)
        if emails:
            name_part = clean_name(re.sub(r"[<>()]|" + re.escape(emails[0]), " ", part, flags=re.I))
            entry = {"email": emails[0]}
            if name_part:
                entry["name"] = name_part
            out.append(entry)
            continue
        name = clean_name(part)
        if name:
            out.append({"name": name})
    return out


_NAME_LIST = r"(?P<names>[A-Za-z0-9@._'\-]+(?:\s*(?:,|and|&)?\s*[A-Za-z0-9@._'\-]+){0,5}?)"
_LIST_END = r"(?=\s+(?:saying|that|about|regarding|explaining|with|and\s+say|and\s+tell|to\s+say|subject|on|in)\b|\s*[,.;:!?]|$)"


def extract_copy_recipients(text: str) -> tuple[str, list[dict], list[dict]]:
    """Removes CC / BCC clauses from text and returns (remaining_text, cc, bcc)."""
    cc: list[dict] = []
    bcc: list[dict] = []

    def take(kind: str):
        def repl(m: re.Match) -> str:
            (bcc if kind == "bcc" else cc).extend(split_recipients(m.group("names")))
            return " "
        return repl

    # "with X in cc" forms first, then "cc X" forms (which must not follow "in"/"on"/"as").
    patterns = [
        ("bcc", r"\b(?:and\s+)?(?:with|keeping|keep|putting|put)\s+" + _NAME_LIST + r"\s+(?:in|on|as)\s+(?:the\s+)?(?:bcc|b\s?c\s?c)\b"),
        ("cc", r"\b(?:and\s+)?(?:with|keeping|keep|putting|put)\s+" + _NAME_LIST + r"\s+(?:in|on|as)\s+(?:the\s+)?(?:cc|c\s?c|copy)\b"),
        ("bcc", r"(?<!\bin\s)(?<!\bon\s)(?<!\bas\s)\b(?:and\s+)?(?:also\s+)?(?:bcc|b\s?c\s?c|blind\s+copy|blind\s+carbon\s+copy)\s+(?:to\s+)?" + _NAME_LIST + _LIST_END),
        ("cc", r"(?<!\bin\s)(?<!\bon\s)(?<!\bas\s)\b(?:and\s+)?(?:also\s+)?(?:cc|c\s?c|carbon\s+copy|copy\s+in|copy)\s+(?:to\s+)?" + _NAME_LIST + _LIST_END),
    ]
    for kind, pat in patterns:
        text = re.sub(pat, take(kind), text, flags=re.I)
    return normalize_spaces(text), cc, bcc


def extract_subject_clause(text: str) -> tuple[str, str | None]:
    """Finds 'with the subject X' / 'subject: X' and removes it from the text."""
    m = re.search(
        r"\b(?:with\s+)?(?:the\s+)?subject(?:\s+line)?\s*(?:as|of|is|being|:|=)?\s*[\"'“]?(?P<subject>.+?)[\"'”]?"
        r"(?=\s+(?:saying|that|and\s+say|and\s+tell|explaining|telling|and\s+the\s+message|message)\b|[.;]|$)",
        text,
        re.I,
    )
    if not m:
        return text, None
    subject = m.group("subject").strip(" ,.\"'")
    remaining = normalize_spaces(text[: m.start()] + " " + text[m.end():])
    return remaining, (subject or None)


# ───────────────────────────── compose parsing ─────────────────────────────

COMPOSE_START = re.compile(
    r"^(?:(?:send|write|compose|draft|create|shoot|prepare|start)\s+(?:out\s+)?(?:an?\s+|the\s+|one\s+)?(?:new\s+|quick\s+|short\s+)?"
    r"(?:e-?mail|mail|message|note|letter)(?:\s+message)?|(?:the|an?|my|new)\s+(?:new\s+)?(?:e-?mail|mail)(?=\s+to\b)|e-?mail|mail|drop\s+(?:a\s+)?(?:line|note)|message)\b\s*(?:to\s+)?",
    re.I,
)
VERB_START = re.compile(
    r"^(?P<verb>tell|inform|notify|let|ask|remind|update|thank|invite|congratulate|request|warn|alert)\b\s*",
    re.I,
)


def _split_recipient_and_rest(rest: str, verb: str | None) -> tuple[str, str, str | None]:
    """Returns (recipient_segment, remainder, connector)."""
    rest = rest.strip()
    m = re.search(r"\s+" + CONNECTOR_RE + r"\b\s*|\s*[,:]\s+", " " + rest, re.I)
    if m and m.start() > 0:
        seg = (" " + rest)[: m.start()].strip()
        conn = m.group(0).strip().lower().strip(",:") or ","
        remainder = (" " + rest)[m.end():].strip()
        return seg, remainder, conn
    # No connector: "Tell Rahul the meeting is postponed" — take the leading name words.
    words = rest.split()
    if not words:
        return "", "", None
    take = 1
    if len(words) > 2 and words[0][:1].isupper() and words[1][:1].isupper() and words[1].lower() not in {"the", "i", "we", "my", "our"}:
        take = 2
    if "@" in words[0]:
        take = 1
    return " ".join(words[:take]), " ".join(words[take:]), None


def parse_compose(text: str) -> dict:
    """Parses a composition command into structured parts (raw message is converted later)."""
    raw = strip_fillers(normalize_spoken_emails(text))
    out = {"recipients": [], "cc": [], "bcc": [], "subject": None, "message": None, "topic": None, "verb": None,
           "connector": None}
    body_text, cc, bcc = extract_copy_recipients(raw)
    out["cc"], out["bcc"] = cc, bcc
    body_text, subject = extract_subject_clause(body_text)
    out["subject"] = subject

    m = COMPOSE_START.match(body_text)
    verb = None
    if m:
        rest = body_text[m.end():]
        verb = "send"
    else:
        vm = VERB_START.match(body_text)
        if not vm:
            return out
        verb = vm.group("verb").lower()
        rest = body_text[vm.end():]
    out["verb"] = verb
    rest = rest.strip(" .")
    if not rest:
        return out

    # "send the email" / "send it" — no recipient.
    if re.fullmatch(r"(?:it|this|that|now|it now|this email|the email|please)", rest, re.I):
        return out

    seg, remainder, connector = _split_recipient_and_rest(rest, verb)
    out["connector"] = connector
    if verb == "let":
        # "let Rahul know (that) ..." — the connector is "know".
        seg = re.sub(r"\s+know$", "", seg, flags=re.I)
        remainder = re.sub(r"^(?:know\s+)?(?:that\s+)?", "", remainder, flags=re.I)
    out["recipients"] = split_recipients(seg)

    if not remainder:
        return out
    if connector in {"about", "regarding", "re"}:
        # "about X saying Y" -> topic X, message Y
        tm = re.search(r"\s+(?:saying|that|explaining|and\s+say|to\s+say)\b\s*(?:that\s+)?", " " + remainder, re.I)
        if tm:
            out["topic"] = (" " + remainder)[: tm.start()].strip(" ,.")
            out["message"] = (" " + remainder)[tm.end():].strip()
        else:
            out["topic"] = remainder.strip(" ,.")
            if verb in {"remind", "ask"}:
                out["message"] = remainder
        return out
    if connector in {"with subject", "subject"}:
        return out
    out["message"] = remainder
    if connector in {"to", "whether", "if", "for"} and verb in {"ask", "remind", "request", "thank", "invite"}:
        out["message"] = f"{connector} {remainder}"
    return out


# ───────────────────────────── modification parsing ─────────────────────────────

def parse_modify(text: str) -> dict:
    """Understands edits like 'change the subject to X', 'add Rahul in CC', 'remove Priya from CC'."""
    t = strip_fillers(normalize_spoken_emails(text)).strip(" .!")
    out = {"field": None, "operation": None, "value": None, "recipients": []}

    m = re.match(
        r"^(?:(?:change|set|update|make|rename|replace|edit|modify|correct)\s+(?:the\s+)?subject(?:\s+line)?"
        r"(?:\s+(?:to|as|into|with))?|(?:the\s+)?subject(?:\s+line)?\s+(?:should\s+be|is|will\s+be|to)|"
        r"(?:use|put)\s+(?:the\s+)?subject)\s*:?\s*(?P<value>.*)$",
        t,
        re.I,
    )
    if m:
        value = m.group("value").strip(" \"'“”.")
        return {**out, "field": "subject", "operation": "set", "value": value or None}

    m = re.match(
        r"^(?:(?:change|set|update|replace|rewrite|edit)\s+(?:the\s+)?(?:message|body|content|text)(?:\s+of\s+the\s+email)?"
        r"(?:\s+(?:to|as|with|so\s+it\s+says|so\s+that\s+it\s+says))?|(?:the\s+)?(?:message|body)\s+should\s+(?:be|say))\s*:?\s*(?P<value>.*)$",
        t,
        re.I,
    )
    if m:
        value = m.group("value").strip(" \"'“”")
        return {**out, "field": "body", "operation": "set", "value": value or None}

    m = re.match(r"^(?:also\s+)?(?:mention|add\s+that|include\s+that|say\s+also|also\s+say|add\s+a\s+line\s+(?:saying|that))\s+(?:that\s+)?(?P<value>.+)$", t, re.I)
    if m:
        return {**out, "field": "body", "operation": "add", "value": m.group("value").strip(" \"'")}

    m = re.match(
        r"^(?:remove|delete|drop|take)\s+(?P<names>.+?)\s+(?:out\s+)?(?:from|of|off)\s+(?:the\s+)?(?P<field>cc|c\s?c|bcc|b\s?c\s?c|recipients?|to\s+field|to)\b",
        t,
        re.I,
    )
    if m:
        field = _field_from(m.group("field"))
        return {**out, "field": field, "operation": "remove", "recipients": split_recipients(m.group("names"))}

    m = re.match(
        r"^(?:add|put|include|keep|insert|copy)\s+(?P<names>.+?)\s+(?:in|into|to|on|as|in\s+the|to\s+the|on\s+the)\s+"
        r"(?:the\s+)?(?P<field>cc|c\s?c|bcc|b\s?c\s?c|carbon\s+copy|blind\s+copy|recipients?|to\s+field)\b",
        t,
        re.I,
    )
    if m:
        return {**out, "field": _field_from(m.group("field")), "operation": "add", "recipients": split_recipients(m.group("names"))}

    m = re.match(r"^(?:also\s+)?(?P<field>cc|c\s?c|bcc|b\s?c\s?c)\s+(?P<names>.+)$", t, re.I)
    if m:
        return {**out, "field": _field_from(m.group("field")), "operation": "add", "recipients": split_recipients(m.group("names"))}

    m = re.match(
        r"^(?:change|set|update|switch|replace)\s+(?:the\s+)?(?P<field>recipient|recipients|receiver|to\s+address|cc|bcc)\s+(?:to|with)\s+(?P<names>.+)$",
        t,
        re.I,
    )
    if m:
        return {**out, "field": _field_from(m.group("field")), "operation": "set", "recipients": split_recipients(m.group("names"))}

    m = re.match(r"^(?:also\s+)?(?:add|include)\s+(?P<names>.+?)(?:\s+(?:as\s+(?:a\s+)?recipient|to\s+(?:the\s+)?(?:email|recipients)))?$", t, re.I)
    if m:
        people = split_recipients(m.group("names"))
        if people:
            return {**out, "field": "to", "operation": "add", "recipients": people}

    m = re.match(r"^(?:change|edit|update|modify)\s+(?:the\s+)?(?P<field>subject|message|body|recipient|recipients|cc|bcc)$", t, re.I)
    if m:
        f = m.group("field").lower()
        return {**out, "field": "body" if f in {"message", "body"} else _field_from(f), "operation": "set"}
    return out


def _field_from(word: str) -> str:
    w = re.sub(r"\s+", "", word.lower())
    if w.startswith("bcc") or w.startswith("blind"):
        return "bcc"
    if w.startswith("cc") or w.startswith("carbon") or w == "copy":
        return "cc"
    return "to"


# ───────────────────────────── mailbox parsing ─────────────────────────────

def parse_sender(text: str) -> str | None:
    m = re.search(r"\bfrom\s+(?P<who>[A-Za-z0-9@._'\-]+(?:\s+[A-Z][A-Za-z'\-]+)?)", normalize_spoken_emails(text))
    if not m:
        return None
    who = m.group("who").strip(" .?")
    if who.lower() in {"me", "my", "the", "inbox", "today", "yesterday"}:
        return None
    if is_email(who):
        return who.lower()
    return clean_name(who)


def parse_read(text: str, has_draft: bool) -> dict:
    t = text.lower()
    sender = parse_sender(text)
    inbox_markers = re.search(r"\b(my|latest|last|newest|recent|new|unread|inbox|received|incoming)\b", t) or sender
    draft_markers = re.search(r"\b(draft|it|back|this email|the email|my email|what i wrote|the message)\b", t)
    target = None
    if inbox_markers and not re.search(r"\b(draft|back|it back)\b", t) and not (
        has_draft and re.search(r"\bmy email\b", t) and not re.search(r"latest|last|new|unread|from", t)
    ):
        target = "inbox"
    elif draft_markers and has_draft:
        target = "draft"
    return {"target": target, "sender": sender, "unread_only": bool(re.search(r"\bunread|new\b", t))}


def parse_search(text: str) -> dict:
    t = strip_fillers(text).strip(" .?!")
    folder = "inbox"
    if re.search(r"\b(sent|outbox)\b", t, re.I):
        folder = "sent"
    elif re.search(r"\bdrafts?\b", t, re.I):
        folder = "drafts"
    elif re.search(r"\btrash\b", t, re.I):
        folder = "trash"
    m = re.search(
        r"\b(?:search|find|look\s+for|look\s+up|show(?:\s+me)?|filter|get)\b(?:\s+(?:my|the|all))?"
        r"(?:\s+(?:sent|inbox|draft|trash))?(?:\s+(?:e-?mails?|messages?|mails?))?"
        r"(?:\s+(?:in|from)\s+(?:my\s+)?(?:inbox|sent(?:\s+items)?|drafts|trash))?"
        r"(?:\s+(?:for|about|regarding|containing|with|related\s+to|on|that\s+mention|mentioning|called|named))?\s*(?P<q>.*)$",
        t,
        re.I,
    )
    query = (m.group("q") if m else t).strip(" \"'.")
    query = re.sub(r"^(?:e-?mails?|messages?)\s+", "", query, flags=re.I)
    query = re.sub(r"\s+(?:in|from)\s+(?:my\s+)?(?:inbox|sent(?:\s+items)?|drafts|trash)$", "", query, flags=re.I)
    sender = parse_sender(text)
    if sender:
        # "invoices from Amazon" -> query "invoices", sender "Amazon"
        query = re.sub(r"\s*\bfrom\s+" + re.escape(sender) + r"\b", "", query, flags=re.I).strip()
        query = re.sub(r"^(?:e-?mails?|messages?)$", "", query, flags=re.I)
    return {"query": query or None, "folder": folder, "sender": sender}


def parse_mailbox_target(text: str) -> dict:
    out = {
        "sender": parse_sender(text),
        "reply_all": bool(re.search(r"\breply\s+(?:to\s+)?all\b|\breply\s+all\b", text, re.I)),
        "recipients": [],
    }
    # "forward this email to Priya" -> recipients [Priya]
    m = re.search(r"^forward\b.*?\bto\s+(?P<names>.+)$", strip_fillers(normalize_spoken_emails(text)).strip(" .!?"), re.I)
    if m:
        names = re.sub(r"\bfrom\s+.*$", "", m.group("names"), flags=re.I)
        out["recipients"] = split_recipients(names)
    return out


def parse_provided_recipient(text: str) -> list[dict]:
    t = strip_fillers(normalize_spoken_emails(text)).strip(" .!")
    t = re.sub(r"^(?:send\s+it\s+|it'?s\s+|it\s+is\s+|the\s+recipient\s+is\s+|to\s+|email\s+|address\s+is\s+|his\s+|her\s+|their\s+)+", "", t, flags=re.I)
    t = re.sub(r"^(?:email\s+)?address\s+is\s+", "", t, flags=re.I)
    return split_recipients(t)


def parse_provided_subject(text: str) -> str:
    t = strip_fillers(text).strip()
    t = re.sub(r"^(?:the\s+)?subject(?:\s+line)?\s*(?:should\s+be|is|will\s+be|:)?\s*", "", t, flags=re.I)
    t = re.sub(r"^(?:make\s+it|call\s+it|use)\s+", "", t, flags=re.I)
    return t.strip(" \"'“”.")
