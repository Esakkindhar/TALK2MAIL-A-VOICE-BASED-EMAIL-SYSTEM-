"""Orchestrates the processors and builds the structured API responses.

Dependency direction (no cycles):
    utils  <-  processors.entity_extraction  <-  processors.command_processor
    utils  <-  processors.semantic_processor
    all of the above  <-  services.nlp_pipeline  <-  app
"""
from __future__ import annotations

from processors import command_processor, entity_extraction, semantic_processor
from utils.text_utils import find_emails, normalize_spaces, normalize_spoken_emails

MAX_TEXT = 2000


class NLPInputError(ValueError):
    """Raised for invalid input; mapped to HTTP 400 by the Flask app."""

    def __init__(self, message: str, code: str = "INVALID_INPUT"):
        super().__init__(message)
        self.code = code


def _empty_entities() -> dict:
    return {
        "recipients": [], "cc": [], "bcc": [], "subject": None, "subject_suggestion": None, "message": None,
        "topic": None, "date": None, "time": None, "tone": None, "field": None, "operation": None, "value": None,
        "query": None, "folder": None, "sender": None, "ordinal": None, "target": None, "unread_only": False,
        "reply_all": False, "important": [],
    }


def analyze(text: str, context: dict | None = None) -> dict:
    if not isinstance(text, str) or not text.strip():
        raise NLPInputError("'text' must be a non-empty string", "MISSING_TEXT")
    if len(text) > MAX_TEXT:
        raise NLPInputError(f"'text' is too long (max {MAX_TEXT} characters)", "TEXT_TOO_LONG")
    if context is not None and not isinstance(context, dict):
        raise NLPInputError("'context' must be an object", "INVALID_CONTEXT")
    context = context or {}
    text = normalize_spaces(text)

    intent, confidence = command_processor.classify(text, context)
    entities = _empty_entities()
    dt = entity_extraction.extract_datetime(text)
    entities["date"], entities["time"] = dt["date"], dt["time"]
    entities["important"] = entity_extraction.extract_important(text)
    entities["tone"] = entity_extraction.extract_tone(text) if intent in {"compose_email", "send_email", "change_tone"} else None
    missing: list[str] = []
    pending = context.get("pending")

    if intent in {"compose_email", "send_email"}:
        parsed = entity_extraction.parse_compose(text)
        message = semantic_processor.to_direct_message(parsed["message"], parsed["verb"], parsed["connector"])
        entities.update(
            recipients=parsed["recipients"], cc=parsed["cc"], bcc=parsed["bcc"], subject=parsed["subject"],
            topic=parsed["topic"], message=message,
        )
        entities["subject_suggestion"] = parsed["subject"] or semantic_processor.suggest_subject(message, parsed["topic"])
        has_any = entities["recipients"] or entities["cc"] or entities["bcc"] or message or parsed["topic"] or parsed["subject"]
        if has_any or intent == "compose_email":
            if not entities["recipients"] and not context.get("has_draft"):
                missing.append("recipient")
            if not message:
                missing.append("message")
    elif intent == "modify_email":
        mod = entity_extraction.parse_modify(text)
        entities.update(field=mod["field"], operation=mod["operation"], value=mod["value"])
        if mod["field"] == "cc":
            entities["cc"] = mod["recipients"]
        elif mod["field"] == "bcc":
            entities["bcc"] = mod["recipients"]
        else:
            entities["recipients"] = mod["recipients"]
        if mod["field"] == "body" and mod["value"]:
            entities["value"] = semantic_processor.to_direct_message(mod["value"], "tell")
        if mod["field"] in {"subject", "body"} and not mod["value"]:
            missing.append(mod["field"])
    elif intent == "change_tone":
        entities["tone"] = entity_extraction.extract_tone(text) or "professional"
    elif intent == "read_email":
        entities.update(entity_extraction.parse_read(text, bool(context.get("has_draft"))))
    elif intent == "search_email":
        s = entity_extraction.parse_search(text)
        entities.update(query=s["query"], folder=s["folder"], sender=s["sender"])
    elif intent in {"reply_email", "forward_email", "delete_email"}:
        entities.update(entity_extraction.parse_mailbox_target(text))
    elif intent == "select_option":
        entities["ordinal"] = entity_extraction.extract_ordinal(text)
        entities["value"] = text
        entities["recipients"] = [{"email": e} for e in find_emails(normalize_spoken_emails(text))]
    elif intent == "provide_information":
        if pending in {"recipient", "recipient_email"}:
            entities["recipients"] = entity_extraction.parse_provided_recipient(text)
            entities["value"] = text
            if not entities["recipients"]:
                missing.append("recipient")
        elif pending == "subject":
            entities["subject"] = entity_extraction.parse_provided_subject(text) or None
            entities["value"] = entities["subject"]
        elif pending == "message":
            entities["message"] = semantic_processor.to_direct_message(text, "tell")
            entities["value"] = entities["message"]
            entities["subject_suggestion"] = semantic_processor.suggest_subject(entities["message"])
        else:
            entities["value"] = text

    requires_confirmation = intent in {"send_email", "delete_email"} or (
        intent == "compose_email" and not missing
    )
    return {
        "success": True,
        "text": text,
        "intent": intent,
        "confidence": round(confidence, 2),
        "entities": entities,
        "missing": missing,
        "requires_confirmation": requires_confirmation,
    }


def generate(payload: dict) -> dict:
    """mode=compose: build an email from a message. mode=rewrite: change the tone of an existing body."""
    if not isinstance(payload, dict):
        raise NLPInputError("Request body must be a JSON object", "INVALID_BODY")
    mode = payload.get("mode", "compose")
    tone = payload.get("tone") or "neutral"
    if tone not in semantic_processor.TONES:
        raise NLPInputError(f"Unsupported tone '{tone}'. Use one of: {', '.join(sorted(semantic_processor.TONES))}", "UNSUPPORTED_TONE")
    sender = str(payload.get("sender_name") or "")[:100]
    recipient = str(payload.get("recipient_name") or "")[:60]
    if mode == "compose":
        message = str(payload.get("message") or "").strip()
        if not message:
            raise NLPInputError("'message' is required for compose mode", "MISSING_MESSAGE")
        body = semantic_processor.compose_body(message, tone, sender, recipient)
        subject = semantic_processor.suggest_subject(message, payload.get("topic") or None)
        return {"success": True, "mode": mode, "tone": tone, "subject": subject, "body": body}
    if mode == "rewrite":
        body = str(payload.get("body") or "").strip()
        if not body:
            raise NLPInputError("'body' is required for rewrite mode", "MISSING_BODY")
        try:
            new_body = semantic_processor.rewrite_body(body, tone, sender, recipient)
        except ValueError as exc:
            raise NLPInputError(str(exc), "EMPTY_BODY") from exc
        return {"success": True, "mode": mode, "tone": tone, "body": new_body}
    raise NLPInputError("mode must be 'compose' or 'rewrite'", "UNSUPPORTED_MODE")
