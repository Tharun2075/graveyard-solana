"""Compare-and-set publish of the dataset (T3).

- One writer at a time: lock file created with O_CREAT|O_EXCL (stale after 2 h).
- Every file is written to a temp name in the same folder, fsynced, then os.replace'd:
  a reader never sees a partial file. version.json is replaced last.
- The version counter moves only when the content changes:
  * same content as what is published -> no write, adopt the published version;
  * published version == the version this run read at its start -> write, version + 1;
  * published version moved on AND content differs -> conflict: write REVIEW-NEEDED.md,
    save our candidate files for a human, never merge, exit non-zero.
"""
import datetime as dt
import hashlib
import json
import os
import time

LOCK = ".publish.lock"
STALE_S = 7200
DATA_FILES = ("universe.json", "ranks.json", "prices.json", "graveyard.csv")


def atomic_write(path, data: bytes):
    tmp = f"{path}.{os.getpid()}.{time.monotonic_ns()}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except FileNotFoundError:
            pass
        raise


def read_version(outdir):
    try:
        with open(os.path.join(outdir, "version.json")) as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return {"version": 0}


def content_hash(files):
    h = hashlib.sha256()
    for name in sorted(files):
        h.update(name.encode() + b"\0" + files[name] + b"\0")
    return h.hexdigest()


def _acquire(outdir, timeout):
    path = os.path.join(outdir, LOCK)
    t0 = time.time()
    while True:
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
            os.write(fd, f"{os.getpid()} {time.time():.0f}\n".encode())
            os.close(fd)
            return path
        except FileExistsError:
            try:
                if time.time() - os.path.getmtime(path) > STALE_S:
                    os.unlink(path)
                    continue
            except FileNotFoundError:
                continue
            if time.time() - t0 > timeout:
                raise TimeoutError(f"publish lock held longer than {timeout}s: {path}")
            time.sleep(0.05)


def publish(outdir, files, meta, base_version, review_dir=None, lock_timeout=600):
    """files: {name: bytes} (without version.json). meta: fields for version.json.
    Returns {"result": "published"|"same"|"conflict", "version": n}."""
    os.makedirs(outdir, exist_ok=True)
    h = content_hash(files)
    lock = _acquire(outdir, lock_timeout)
    try:
        cur = read_version(outdir)
        cv = int(cur.get("version") or 0)
        if cur.get("content_hash") == h:
            return {"result": "same", "version": cv}
        if cv != base_version:
            stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            saved = None
            if review_dir:
                saved = os.path.join(review_dir, f"candidate-{stamp}-{os.getpid()}")
                os.makedirs(saved, exist_ok=True)
                for name, data in files.items():
                    atomic_write(os.path.join(saved, name), data)
                atomic_write(os.path.join(saved, "version.json"),
                             json.dumps(dict(meta, content_hash=h), indent=1).encode())
            note = (
                "# REVIEW-NEEDED: dataset version conflict\n\n"
                f"- When: {stamp}\n"
                f"- This run started from version {base_version}; the published version is now {cv} "
                f"(built_at {cur.get('built_at')}).\n"
                f"- Published content hash: {cur.get('content_hash')}\n"
                f"- This run's content hash: {h}\n"
                f"- This run's files were NOT published (never merged). Saved for review: {saved}\n"
                "- To resolve: compare the two sets, then re-run `make data` (it starts from the "
                "current version) or copy the chosen set by hand and delete this file.\n"
            )
            atomic_write(os.path.join(outdir, "REVIEW-NEEDED.md"), note.encode())
            return {"result": "conflict", "version": cv}
        hold = float(os.environ.get("GRAVEYARD_PUBLISH_HOLD", "0") or 0)  # test hook: widen the race
        if hold:
            time.sleep(hold)
        for name in sorted(files):
            atomic_write(os.path.join(outdir, name), files[name])
        out = dict(meta, version=cv + 1, content_hash=h)
        atomic_write(os.path.join(outdir, "version.json"), (json.dumps(out, indent=1) + "\n").encode())
        return {"result": "published", "version": cv + 1}
    finally:
        try:
            os.unlink(lock)
        except FileNotFoundError:
            pass
