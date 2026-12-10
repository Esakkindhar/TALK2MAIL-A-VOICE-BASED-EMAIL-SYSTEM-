"""NLP engine tests: intents, entities, generation and HTTP error handling.

Run:  python -m pytest -q        (from the nlp-engine folder)
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import create_app  # noqa: E402
from processors import entity_extraction as ee  # noqa: E402
from processors import semantic_processor as sp  # noqa: E402
from services.nlp_pipeline import NLPInputError, analyze, generate  # noqa: E402

DRAFT = {"has_draft": True, "state": "REVIEW"}


def names(items):
    return [i.get("name") or i.get("email") for i in items]


# ── Required test commands from the specification ─────────────────────────

def test_send_an_email_to_rahul():
    r = analyze("Send an email to Rahul.")
    assert r["intent"] == "send_email"
    assert names(r["entities"]["recipients"]) == ["Rahul"]
    assert "message" in r["missing"]


def test_tell_alex_that_i_will_attend():
    r = analyze("Tell Alex that I will attend the meeting.")
    assert r["intent"] == "compose_email"
    assert names(r["entities"]["recipients"]) == ["Alex"]
    assert r["entities"]["message"] == "I will attend the meeting."
    assert r["entities"]["subject_suggestion"]
    assert r["missing"] == []


def test_change_the_subject_without_value_asks_for_it():
    r = analyze("Change the subject.", DRAFT)
    assert r["intent"] == "modify_email"
    assert r["entities"]["field"] == "subject"
    assert r["entities"]["value"] is None
    assert "subject" in r["missing"]


def test_add_priya_in_cc_does_not_touch_primary_recipient():
    r = analyze("Add Priya in CC.", DRAFT)
    assert r["intent"] == "modify_email"
    assert r["entities"]["field"] == "cc" and r["entities"]["operation"] == "add"
    assert names(r["entities"]["cc"]) == ["Priya"]
    assert r["entities"]["recipients"] == []


def test_read_the_email_targets_draft_when_composing():
    r = analyze("Read the email.", DRAFT)
    assert r["intent"] == "read_email"
    assert r["entities"]["target"] == "draft"


def test_cancel_the_email():
    assert analyze("Cancel the email.", DRAFT)["intent"] == "cancel"


def test_confirm_sending():
    assert analyze("Confirm sending.", {"state": "AWAITING_CONFIRMATION"})["intent"] == "confirm"


# ── Spec examples & entity extraction ─────────────────────────────────────

def test_spec_example_full_command():
    r = analyze("Send an email to Rahul explaining that I completed the project and will submit the report tomorrow.")
    e = r["entities"]
    assert names(e["recipients"]) == ["Rahul"]
    assert e["message"] == "I completed the project and will submit the report tomorrow."
    assert e["date"] is not None
    assert r["requires_confirmation"] is True


def test_semantic_tell_is_composition():
    r = analyze("Tell Rahul that the meeting is postponed to Monday.")
    assert r["intent"] == "compose_email"
    assert r["entities"]["subject_suggestion"] == "Meeting Postponement"
    assert r["entities"]["message"] == "The meeting is postponed to Monday."


def test_about_topic_becomes_subject_and_asks_for_message():
    r = analyze("Send an email to Alex about the project update.")
    assert r["entities"]["topic"] == "the project update"
    assert r["entities"]["subject_suggestion"] == "Project Update"
    assert r["entities"]["message"] is None
    assert "message" in r["missing"]


def test_never_invents_email_from_name():
    r = analyze("Send an email to Rahul saying hello")
    assert r["entities"]["recipients"] == [{"name": "Rahul"}]
    assert all("email" not in rec for rec in r["entities"]["recipients"])


def test_spoken_email_address_is_normalised():
    r = analyze("email rahul dot sharma at example dot com that the build passed")
    assert r["entities"]["recipients"][0]["email"] == "rahul.sharma@example.com"


def test_multiple_recipients_cc_and_time():
    r = analyze("Send an email to Rahul and Priya with Alex in cc saying the launch is on Friday at 3 pm")
    e = r["entities"]
    assert names(e["recipients"]) == ["Rahul", "Priya"]
    assert names(e["cc"]) == ["Alex"]
    assert e["time"] == "15:00"
    assert e["message"] == "The launch is on Friday at 3 pm."


def test_bcc_extraction():
    e = analyze("email Rahul bcc Priya that the budget is approved")["entities"]
    assert names(e["bcc"]) == ["Priya"] and names(e["recipients"]) == ["Rahul"]


def test_explicit_subject_clause():
    e = analyze("email rahul@example.com with the subject Budget Review saying please review the budget")["entities"]
    assert e["subject"] == "Budget Review"
    assert e["message"] == "Please review the budget."


def test_pronouns_are_not_recipients_and_become_second_person():
    r = analyze("Tell him the project is completed.", {"state": "COMPOSING", "pending": "message", "has_draft": True})
    assert r["entities"]["recipients"] == []
    assert r["entities"]["message"] == "The project is completed."
    r = analyze("Let Alex know that his laptop is ready")
    assert r["entities"]["message"] == "Your laptop is ready."


def test_ask_and_remind_are_converted_to_direct_speech():
    assert analyze("Ask Rahul whether he can join the call")["entities"]["message"] == "Could you let me know whether you can join the call?"
    assert analyze("Remind Priya to submit her timesheet")["entities"]["message"] == "This is a friendly reminder to submit your timesheet."


def test_subject_change_with_value_does_not_touch_body():
    r = analyze("Change the subject to Meeting Reminder.", DRAFT)
    assert r["entities"]["field"] == "subject"
    assert r["entities"]["value"] == "Meeting Reminder"
    assert r["entities"]["message"] is None


def test_remove_from_cc():
    r = analyze("Remove Priya from CC", DRAFT)
    assert r["intent"] == "modify_email" and r["entities"]["operation"] == "remove"


def test_tone_change():
    r = analyze("Make the email more professional.", DRAFT)
    assert r["intent"] == "change_tone" and r["entities"]["tone"] == "professional"


def test_mailbox_commands():
    s = analyze("Search for invoices from Amazon")
    assert s["intent"] == "search_email" and s["entities"]["query"] == "invoices" and s["entities"]["sender"] == "Amazon"
    assert analyze("search sent emails about budget")["entities"]["folder"] == "sent"
    rep = analyze("Reply to the last email from Rahul")
    assert rep["intent"] == "reply_email" and rep["entities"]["sender"] == "Rahul"
    fwd = analyze("Forward the last email from Rahul to Priya")
    assert fwd["intent"] == "forward_email" and names(fwd["entities"]["recipients"]) == ["Priya"]
    assert analyze("Delete the last email")["intent"] == "delete_email"
    rd = analyze("Read my latest email from Rahul")
    assert rd["entities"]["target"] == "inbox" and rd["entities"]["sender"] == "Rahul"


def test_save_draft_and_help():
    assert analyze("save it as a draft", DRAFT)["intent"] == "save_draft"
    assert analyze("what can you do")["intent"] == "help"


# ── Confirmation safety ───────────────────────────────────────────────────

@pytest.mark.parametrize("text", ["yes", "Yes, send it", "confirm", "go ahead", "okay send it now", "Yes please."])
def test_clear_confirmations(text):
    assert analyze(text, {"state": "AWAITING_CONFIRMATION"})["intent"] == "confirm"


@pytest.mark.parametrize(
    "text",
    [
        "yes I think the weather is nice today",
        "what time is it",
        "the yes men is a good film",
        "I'm not sure yet, maybe later we can talk about yesterday",
    ],
)
def test_unrelated_speech_is_never_confirmation(text):
    assert analyze(text, {"state": "AWAITING_CONFIRMATION"})["intent"] != "confirm"


def test_bare_send_is_confirmation_only_when_awaiting():
    assert analyze("Send the email.", {"state": "REVIEW", "has_draft": True})["intent"] == "send_email"
    assert analyze("Send the email.", {"state": "AWAITING_CONFIRMATION", "has_draft": True})["intent"] == "confirm"


@pytest.mark.parametrize("text", ["no", "don't send it", "not yet", "wait"])
def test_rejections(text):
    assert analyze(text, {"state": "AWAITING_CONFIRMATION"})["intent"] == "reject"


def test_contact_selection_and_provided_info():
    assert analyze("the second one", {"pending": "select_contact"})["entities"]["ordinal"] == 2
    r = analyze("rahul at example dot com", {"pending": "recipient_email", "has_draft": True})
    assert r["intent"] == "provide_information" and r["entities"]["recipients"][0]["email"] == "rahul@example.com"
    r = analyze("Quarterly results", {"pending": "subject", "has_draft": True})
    assert r["intent"] == "provide_information" and r["entities"]["subject"] == "Quarterly results"


def test_unknown_and_invalid_input():
    assert analyze("what's the weather like")["intent"] == "unknown"
    with pytest.raises(NLPInputError):
        analyze("")
    with pytest.raises(NLPInputError):
        analyze("x" * 3000)
    with pytest.raises(NLPInputError):
        analyze("hello", context="not-an-object")


# ── Generation ────────────────────────────────────────────────────────────

def test_generate_compose_structure():
    r = generate({"mode": "compose", "message": "I completed the project.", "sender_name": "Ben", "recipient_name": "Rahul"})
    assert r["body"].startswith("Hi Rahul,")
    assert "I wanted to let you know that I completed the project." in r["body"]
    assert r["body"].rstrip().endswith("Ben")
    assert r["subject"] == "Project Completion"


def test_generate_rewrite_professional_keeps_content():
    casual = "Hey Rahul,\n\nI'm gonna be late, can't make it before 10. Thanks!\n\nCheers,\nBen"
    out = generate({"mode": "rewrite", "body": casual, "tone": "professional", "sender_name": "Ben", "recipient_name": "Rahul"})["body"]
    assert out.startswith("Dear Rahul,")
    assert "going to be late" in out and "cannot" in out and "Kind regards," in out
    assert "gonna" not in out and "Cheers" not in out


def test_generate_errors():
    with pytest.raises(NLPInputError):
        generate({"mode": "compose"})
    with pytest.raises(NLPInputError):
        generate({"mode": "rewrite", "body": "x", "tone": "sarcastic"})
    with pytest.raises(NLPInputError):
        generate({"mode": "unknown", "message": "x"})


def test_datetime_and_important_entities():
    dt = ee.extract_datetime("see you tomorrow at 4:30 pm")
    assert dt["time"] == "16:30" and dt["date"]
    imp = ee.extract_important("Pay ₹5,000 to a@b.com by 5th March, a 10% discount")
    kinds = {i["type"] for i in imp}
    assert {"money", "email", "percentage", "date"} <= kinds
    assert sp.suggest_subject("Could you send me the slides?") == "Quick Question"


# ── Flask HTTP layer ──────────────────────────────────────────────────────

@pytest.fixture()
def client():
    return create_app().test_client()


def test_health(client):
    r = client.get("/health")
    assert r.status_code == 200 and r.get_json()["status"] == "ok"


def test_process_endpoint(client):
    r = client.post("/api/process", json={"text": "Tell Alex that I will attend the meeting.", "context": {}})
    data = r.get_json()
    assert r.status_code == 200 and data["success"] and data["intent"] == "compose_email"


def test_invalid_json_is_400(client):
    r = client.post("/api/process", data="{not json", content_type="application/json")
    assert r.status_code == 400 and r.get_json()["error"]["code"] == "INVALID_JSON"


def test_wrong_content_type_is_400(client):
    r = client.post("/api/process", data="text=hi")
    assert r.status_code == 400 and r.get_json()["error"]["code"] == "INVALID_CONTENT_TYPE"


def test_missing_text_is_400(client):
    r = client.post("/api/process", json={"context": {}})
    assert r.status_code == 400 and r.get_json()["error"]["code"] == "MISSING_TEXT"


def test_unknown_route_and_method(client):
    assert client.get("/nope").status_code == 404
    assert client.get("/api/process").status_code == 405


def test_generate_endpoint(client):
    r = client.post("/api/generate", json={"mode": "compose", "message": "hello there", "tone": "friendly"})
    assert r.status_code == 200 and r.get_json()["body"].startswith("Hi there!")


@pytest.mark.parametrize("spoken,expected", [
    ("r a h u l at g m a i l dot c o m", "rahul@gmail.com"),
    ("r a h u l @ gmail.com", "rahul@gmail.com"),
    ("r a h u l@gmail.com", "rahul@gmail.com"),
    ("R. A. H. U. L. at gmail dot com", "rahul@gmail.com"),
    ("r a h u l at gmail.com", "rahul@gmail.com"),
    ("r a h u l dot s at g m a i l dot c o dot i n", "rahul.s@gmail.co.in"),
])
def test_spelled_email_in_to_and_cc(spoken, expected):
    to = analyze(f"send an email to {spoken} saying hello")
    assert [r["email"] for r in to["entities"]["recipients"]] == [expected]
    cc = analyze(f"add {spoken} in cc", {"state": "COMPOSING", "has_draft": True})
    assert [r["email"] for r in cc["entities"]["cc"]] == [expected]
