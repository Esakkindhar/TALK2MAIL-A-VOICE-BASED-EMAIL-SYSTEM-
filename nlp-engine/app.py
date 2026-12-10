"""VoiceMail NLP engine (Flask).

Run:  python app.py        (serves on http://127.0.0.1:5001 by default)
"""
from __future__ import annotations

import logging
import os
import sys

if sys.version_info < (3, 10):  # pragma: no cover - guard for old interpreters
    sys.exit("VoiceMail NLP engine requires Python 3.10+ (3.13 recommended).")

try:
    from flask import Flask, jsonify, request
    from werkzeug.exceptions import HTTPException
except ImportError as exc:  # pragma: no cover - clear message for missing dependencies
    sys.exit(f"Missing dependency: {exc.name}. Run: python -m pip install -r requirements.txt")

try:
    from dotenv import load_dotenv

    load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
except ImportError:  # python-dotenv is optional
    pass

from processors.command_processor import INTENTS
from services.nlp_pipeline import NLPInputError, analyze, generate

VERSION = "1.0.0"
log = logging.getLogger("voicemail.nlp")


def error(status: int, code: str, message: str):
    return jsonify({"success": False, "error": {"code": code, "message": message}}), status


def create_app() -> Flask:
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 256 * 1024
    app.json.sort_keys = False

    def json_body() -> dict:
        if not request.is_json:
            raise NLPInputError("Content-Type must be application/json", "INVALID_CONTENT_TYPE")
        data = request.get_json(silent=True)
        if data is None:
            raise NLPInputError("Request body is not valid JSON", "INVALID_JSON")
        if not isinstance(data, dict):
            raise NLPInputError("Request body must be a JSON object", "INVALID_BODY")
        return data

    @app.get("/health")
    def health():
        return jsonify({"success": True, "status": "ok", "service": "voicemail-nlp", "version": VERSION})

    @app.get("/api/intents")
    def intents():
        return jsonify({"success": True, "intents": INTENTS})

    @app.post("/api/process")
    def process():
        data = json_body()
        result = analyze(data.get("text"), data.get("context"))
        log.info("intent=%s confidence=%.2f", result["intent"], result["confidence"])  # never log the transcript
        return jsonify(result)

    @app.post("/api/generate")
    def generate_route():
        return jsonify(generate(json_body()))

    @app.errorhandler(NLPInputError)
    def handle_input_error(exc: NLPInputError):
        return error(400, exc.code, str(exc))

    @app.errorhandler(HTTPException)
    def handle_http(exc: HTTPException):
        codes = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED", 413: "PAYLOAD_TOO_LARGE", 400: "BAD_REQUEST"}
        return error(exc.code or 500, codes.get(exc.code, "HTTP_ERROR"), exc.description or exc.name)

    @app.errorhandler(Exception)
    def handle_unexpected(exc: Exception):
        log.exception("NLP processing error")
        return error(500, "NLP_PROCESSING_ERROR", "The language engine could not process this request.")

    return app


app = create_app()

if __name__ == "__main__":
    logging.basicConfig(level=os.getenv("NLP_LOG_LEVEL", "INFO"), format="[%(asctime)s] %(levelname)s %(name)s: %(message)s")
    host = os.getenv("NLP_HOST", "127.0.0.1")
    port = int(os.getenv("NLP_PORT", "5001"))
    debug = os.getenv("NLP_DEBUG", "false").lower() == "true"
    if debug:
        app.run(host=host, port=port, debug=True)
    else:
        try:
            from waitress import serve

            log.info("VoiceMail NLP engine %s listening on http://%s:%s (waitress)", VERSION, host, port)
            serve(app, host=host, port=port, threads=8)
        except ImportError:
            log.info("waitress not installed; using Flask development server")
            app.run(host=host, port=port, debug=False)
