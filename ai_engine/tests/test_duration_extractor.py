
import unittest

from ai_engine.nlp.duration_extractor import extract_duration


class TestDurationExtractor(unittest.TestCase):

    def test_minutes(self):
        self.assertEqual(
            extract_duration("Open YouTube for 10 minutes"), 600
        )

    def test_hours(self):
        self.assertEqual(
            extract_duration("Play Spotify for 1 hour"), 3600
        )

    def test_seconds(self):
        self.assertEqual(
            extract_duration("Play music for 30 seconds"), 30
        )

    def test_combined_duration(self):
        self.assertEqual(
            extract_duration("Play music for 1 hour 20 minutes"), 4800
        )

    def test_no_duration(self):
        self.assertIsNone(
            extract_duration("Open YouTube")
        )

    def test_empty_input(self):
        self.assertIsNone(extract_duration(""))


if __name__ == "__main__":
    unittest.main()
