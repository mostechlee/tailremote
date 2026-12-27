"""Prepare a stable upstream merge in an ephemeral checkout. Never push from here."""
import argparse
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile

UPSTREAM = "https://github.com/LewisOrton/tailremote.git"
VERSION = r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)"
CMAKE = "windows/CMakeLists.txt"
I18N = "web/i18n.js"
VERSION_FIELD = re.compile(r'(?m)^(set\(TAILREMOTE_VERSION\s+")v?(' + VERSION + r')(")')
HASH_FIELD = re.compile(r"(?m)^(export const I18N_VERSION = ')([0-9a-f]{12})(';)")


def git(*args):
    return subprocess.check_output(["git", *args], text=True).strip()


def version_tuple(version):
    return tuple(map(int, version.split(".")))


def set_generated_field(path, pattern, value, conflicts):
    """Resolve only the generated token, preserving any other edits on both sides."""
    def normalize(src):
        out, count = pattern.subn(lambda m: m[1] + value + m[3], src)
        if count != 1:
            raise ValueError(f"Expected one generated field in {path}")
        return out

    target = Path(path)
    if not target.is_file() or target.is_symlink():
        raise ValueError(f"Expected a regular file at {path}")
    if path in conflicts:
        with tempfile.TemporaryDirectory() as directory:
            sides = []
            for stage in (2, 1, 3):  # ours, common ancestor, upstream
                side = Path(directory, str(stage))
                src = subprocess.check_output(["git", "show", f":{stage}:{path}"], text=True)
                side.write_text(normalize(src))
                sides.append(side)
            subprocess.run(["git", "merge-file", *sides], check=True)
            merged = sides[0].read_text()
    else:
        merged = normalize(target.read_text())
    target.write_text(merged)
    git("add", "--", path)


def prepare(tag, rebuild=False):
    if not re.fullmatch("v" + VERSION, tag):
        raise ValueError(f"Unexpected stable release tag {tag!r}")
    version = tag[1:]
    current = VERSION_FIELD.search(Path(CMAKE).read_text())[2]
    if version_tuple(version) < version_tuple(current):
        raise ValueError(f"Refusing to downgrade {current} to {version}")
    if git("status", "--porcelain"):
        raise ValueError("A clean checkout is required")
    base = git("rev-parse", "HEAD")
    git("fetch", "--no-tags", UPSTREAM, "refs/tags/" + tag)
    release = git("rev-parse", "FETCH_HEAD^{commit}")
    if git("merge-base", base, release) == release:
        if current != version:
            raise ValueError(f"{tag} is already in history but the branch reports {current}")
        return base if rebuild else None
    if version == current:
        raise ValueError(f"{tag} does not match the commit already integrated")

    # Load the fork's hash generator before checking out any upstream changes.
    pack_hash = runpy.run_path("scripts/minify-web.py")["_compute_i18n_packs"]
    merge = subprocess.run(["git", "merge", "--no-commit", "--no-ff", release])
    if not Path(git("rev-parse", "--git-path", "MERGE_HEAD")).is_file():
        raise RuntimeError("Git did not prepare a two-parent merge")
    if merge.returncode not in (0, 1):
        merge.check_returncode()

    # Changes to Actions and the updater itself require separate review.
    git("restore", "--source=HEAD", "--staged", "--worktree", "--",
        ".github/workflows", ".github/game-mouse")
    conflicts = set(git("diff", "--name-only", "--diff-filter=U").splitlines())
    unresolved = conflicts - {CMAKE, I18N}
    if unresolved:
        raise ValueError("Manual merge required for " + ", ".join(sorted(unresolved)))

    set_generated_field(CMAKE, VERSION_FIELD, version, conflicts)
    set_generated_field(I18N, HASH_FIELD, pack_hash("web/i18n")[0], conflicts)
    git("diff", "--cached", "--check", "--", CMAKE, I18N)
    git("commit", "-m", f"Merge TailRemote {tag} into the game mouse and crosshair branch")
    return git("rev-parse", "HEAD")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tag")
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()
    candidate = prepare(args.tag, args.rebuild)
    if candidate:
        git("bundle", "create", str(Path(os.environ["RUNNER_TEMP"], "source.bundle")), "HEAD")
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print(f"candidate={candidate}", file=output)
        print(f"Prepared {args.tag} at {candidate}")
    else:
        print(f"{args.tag} is already integrated. Nothing to build.")
