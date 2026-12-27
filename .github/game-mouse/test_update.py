"""Offline tests with disposable Git history. Run with python3 .github/game-mouse/test_update.py."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import update
from update import git, prepare


class UpdateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(temp.name)
        self.patch = patch.object(update, "UPSTREAM", temp.name)
        self.patch.start()
        self.addCleanup(self.patch.stop)

        git("init", "-q", "-b", "upstream")
        git("config", "user.name", "test")
        git("config", "user.email", "test@example.com")
        git("config", "commit.gpgsign", "false")
        for directory in ["windows", "web", "scripts", ".github/workflows", ".github/game-mouse"]:
            Path(directory).mkdir(parents=True)
        Path(update.CMAKE).write_text('set(TAILREMOTE_VERSION "2.0.0" CACHE STRING "")\n')
        Path(update.I18N).write_text("export const I18N_VERSION = 'aaaaaaaaaaaa';\n")
        Path("scripts/minify-web.py").write_text("def _compute_i18n_packs(path): return 'dddddddddddd', {}\n")
        Path(".github/workflows/build.yml").write_text("original\n")
        Path("web/input.js").write_text("original\n")
        git("add", ".")
        git("commit", "-qm", "Base")
        git("tag", "-a", "v2.5.1", "-m", "Previous release")
        git("switch", "-qc", "game")
        Path(update.CMAKE).write_text('set(TAILREMOTE_VERSION "2.5.1" CACHE STRING "")\n')
        Path(update.I18N).write_text("export const I18N_VERSION = 'bbbbbbbbbbbb';\n")
        Path(".github/workflows/build.yml").write_text("fork\n")
        Path(".github/game-mouse/update.py").write_text("fork\n")
        Path("web/input.js").write_text("game mouse\n")
        git("add", ".")
        git("commit", "-qm", "Game mouse")
        self.base = git("rev-parse", "HEAD")

    def release(self, conflict=False):
        git("switch", "-q", "upstream")
        Path(update.CMAKE).write_text('set(TAILREMOTE_VERSION "2.5.2" CACHE STRING "")\n')
        Path(update.I18N).write_text("export const I18N_VERSION = 'cccccccccccc';\n")
        Path(".github/workflows/build.yml").write_text("upstream\n")
        Path(".github/workflows/new.yml").write_text("upstream\n")
        Path("web/new.js").write_text("release\n")
        if conflict:
            Path("web/input.js").write_text("conflict\n")
        git("add", ".")
        git("commit", "-qm", "New release")
        git("tag", "v2.5.2")
        git("switch", "-q", "game")

    def test_current_and_manual_rebuild(self):
        self.assertIsNone(prepare("v2.5.1"))
        self.assertEqual(prepare("v2.5.1", True), self.base)

    def test_new_release(self):
        self.release()
        result = prepare("v2.5.2")
        self.assertEqual(git("rev-parse", result + "^1"), self.base)
        self.assertEqual(git("rev-parse", result + "^2"), git("rev-parse", "v2.5.2"))
        self.assertFalse(git("diff", "--name-only", self.base, result, "--", ".github"))
        self.assertEqual(Path("web/input.js").read_text(), "game mouse\n")
        self.assertTrue(Path("web/new.js").exists())
        self.assertIn("2.5.2", Path(update.CMAKE).read_text())
        self.assertIn("dddddddddddd", Path(update.I18N).read_text())
        self.assertIsNone(prepare("v2.5.2"))

    def test_refuse_conflicting_code(self):
        self.release(conflict=True)
        with self.assertRaisesRegex(ValueError, "web/input.js"):
            prepare("v2.5.2")
        self.assertEqual(git("rev-parse", "HEAD"), self.base)

    def test_reject_invalid_tags_and_downgrades(self):
        for tag in ("v2.5.2-beta", "v2.4.9", "v2.5.20/foo", "main"):
            with self.assertRaises(ValueError):
                prepare(tag)
        self.assertEqual(git("rev-parse", "HEAD"), self.base)


if __name__ == "__main__":
    unittest.main()
