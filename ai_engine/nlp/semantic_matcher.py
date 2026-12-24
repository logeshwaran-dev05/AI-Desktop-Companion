import math
import re
from collections import Counter
from typing import Dict, List

try:
    from sentence_transformers import SentenceTransformer
    from sentence_transformers.util import cos_sim

    HAS_SENTENCE_TRANSFORMERS = True

except ImportError:
    SentenceTransformer = None
    cos_sim = None
    HAS_SENTENCE_TRANSFORMERS = False


class SemanticMatcher:
    """
    Fast semantic intent router for all JM Vertex desktop companion actions and multitasking.
    Uses local SentenceTransformer embeddings when installed, and falls back to a
    sub-5ms character n-gram + token TF-IDF cosine scorer so typos and varied phrasing
    still route accurately with zero external dependencies.
    """

    def __init__(self):
        self.intent_examples: Dict[str, List[str]] = {
            "open_application": [
                "Open an application",
                "Launch Notepad",
                "Start Chrome",
                "Open Calculator",
                "Run Visual Studio Code",
                "Open File Explorer",
            ],
            "close_application": [
                "Close Notepad",
                "Close Chrome",
                "Close the active window",
                "Exit Calculator",
                "Shut down Paint",
            ],
            "open_and_type": [
                "Open Notepad and type hello",
                "Launch Notepad and write a note",
                "opne note pad adn teype hi",
                "Start text editor and type good morning",
            ],
            "type_text": [
                "Type hello world",
                "Write a few lines in Notepad",
                "Enter my name here",
                "Type a short note",
            ],
            "ai_prompt": [
                "Ask ChatGPT to explain docker",
                "Prompt Gemini for Python tips",
                "Ask Claude to summarize this",
                "Type in GPT write a Python script",
            ],
            "ai_prompt_to_paste": [
                "Type in GPT write a leave mail and get info and paste in mail",
                "Ask GPT to write an email and paste in Gmail",
                "Ask ChatGPT to draft a note and paste in Notepad",
                "Type leave letter in GPT and paste at docs.google.com",
            ],
            "clipboard_copy": [
                "Copy selected text",
                "Copy this",
                "Copy from ChatGPT",
                "Copy text from Notepad",
            ],
            "clipboard_paste": [
                "Paste into Notepad",
                "Paste in docs.google.com",
                "Paste at reddit.com",
                "Paste here",
            ],
            "copy_and_paste": [
                "Copy from GPT and paste at Notepad",
                "Copy from Chrome and paste into Gmail",
                "Copy text from Notepad and paste at Notion",
            ],
            "play_media": [
                "Play Believer on YouTube",
                "Play lofi music on Spotify",
                "Watch YouTube videos",
                "Stream music",
            ],
            "timed_media_scroll": [
                "Play YouTube Shorts for 10 min",
                "Scroll reels for ten minutes",
                "Watch YouTube Shorts for half an hour",
                "Play music on YouTube for 5 minutes",
            ],
            "search_web_app": [
                "Search Python tutorial on YouTube",
                "Search AI news on Google",
                "Look up React hooks on GitHub",
                "Search machine learning on Wikipedia",
            ],
            "navigate_url": [
                "Go to github.com",
                "Visit docs.google.com",
                "Open https://mail.google.com",
                "Navigate to reddit.com",
            ],
            "press_hotkey": [
                "Press ctrl+c",
                "Hit alt+tab",
                "Press enter",
                "Take a screenshot",
                "Mute volume",
                "Volume up",
                "Next track",
            ],
            "compose_email": [
                "Send an email to hr@company.com",
                "Compose an email in Gmail",
                "Draft an email to my manager",
            ],
            "whatsapp_message": [
                "Message Rahul on WhatsApp saying I am on the way",
                "Send a WhatsApp message to Mom saying reached safely",
            ],
            "window_control": [
                "Minimize the window",
                "Maximize the window",
                "Make it full screen",
                "Minimize Chrome",
            ],
            "multi_step": [
                "Open Notepad and open Calculator and play Believer on YouTube",
                "Open Notepad and type hi, then open Calculator",
                "Open Notepad, Calculator, and Chrome",
                "Ask GPT for a joke and open Notepad and play YouTube",
                "Copy from GPT and paste at Notepad and open Chrome",
            ],
        }

        if not HAS_SENTENCE_TRANSFORMERS or SentenceTransformer is None:
            self.model = None
            self.intent_embeddings = {}
            self._ngram_vectors = {
                intent: [self._featurize(ex) for ex in examples]
                for intent, examples in self.intent_examples.items()
            }
            return

        self.model = SentenceTransformer(
            "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
        )
        self.intent_embeddings = {
            intent: self.model.encode(examples, convert_to_tensor=True)
            for intent, examples in self.intent_examples.items()
        }
        self._ngram_vectors = {}

    @staticmethod
    def _featurize(text: str) -> Counter:
        clean = " ".join(re.sub(r"[^a-z0-9.+@ ]+", " ", text.lower()).split())
        feats: Counter = Counter()
        words = clean.split()
        for w in words:
            feats[f"w:{w}"] += 1.5
            padded = f"^{w}$"
            for i in range(max(1, len(padded) - 2)):
                feats[f"g:{padded[i:i+3]}"] += 1.0
        for i in range(len(words) - 1):
            feats[f"b:{words[i]}_{words[i+1]}"] += 2.0
        return feats

    @staticmethod
    def _cosine(v1: Counter, v2: Counter) -> float:
        if not v1 or not v2:
            return 0.0
        common = set(v1.keys()) & set(v2.keys())
        dot = sum(v1[k] * v2[k] for k in common)
        if dot <= 0:
            return 0.0
        n1 = math.sqrt(sum(val * val for val in v1.values()))
        n2 = math.sqrt(sum(val * val for val in v2.values()))
        return dot / (n1 * n2) if (n1 and n2) else 0.0

    def _lightweight_scores(self, user_input: str) -> Dict[str, float]:
        q_vec = self._featurize(user_input)
        scores: Dict[str, float] = {}
        for intent, vecs in self._ngram_vectors.items():
            scores[intent] = max((self._cosine(q_vec, v) for v in vecs), default=0.0)
        return scores

    def predict_intent(self, user_input: str):
        if not user_input or not user_input.strip():
            return {
                "intent": None,
                "confidence": 0.0,
                "status": "empty_input",
                "message": "Please enter a command.",
            }

        if self.model is None or not self.intent_embeddings or cos_sim is None:
            results = self._lightweight_scores(user_input)
            ranked = sorted(results.items(), key=lambda item: item[1], reverse=True)
            best_intent, best_score = ranked[0] if ranked else (None, 0.0)
            if best_score < 0.25:
                return {
                    "intent": None,
                    "confidence": best_score,
                    "all_scores": results,
                    "status": "unsupported",
                    "message": "Unsupported command.",
                }
            return {
                "intent": best_intent,
                "confidence": round(best_score, 4),
                "all_scores": results,
                "status": "recognized",
                "message": "Intent recognized via local semantic vector matcher.",
            }

        input_embedding = self.model.encode(user_input, convert_to_tensor=True)
        results = {}
        for intent, embeddings in self.intent_embeddings.items():
            similarity_scores = cos_sim(input_embedding, embeddings)
            results[intent] = float(similarity_scores.max().item())

        ranked_results = sorted(results.items(), key=lambda item: item[1], reverse=True)
        if not ranked_results:
            return {
                "intent": None,
                "confidence": 0.0,
                "status": "unsupported",
                "message": "No matching intent found.",
            }

        best_intent, best_score = ranked_results[0]
        second_score = ranked_results[1][1] if len(ranked_results) > 1 else 0.0

        MIN_CONFIDENCE = 0.55
        MIN_MARGIN = 0.08

        if best_score < MIN_CONFIDENCE:
            return {
                "intent": None,
                "confidence": best_score,
                "all_scores": results,
                "status": "unsupported",
                "message": "I could not understand the command.",
            }

        if best_score - second_score < MIN_MARGIN:
            return {
                "intent": best_intent,
                "confidence": best_score,
                "all_scores": results,
                "status": "clarification_required",
                "message": "Could you clarify what action you want?",
            }

        return {
            "intent": best_intent,
            "confidence": best_score,
            "all_scores": results,
            "status": "recognized",
            "message": "Intent recognized successfully.",
        }
