"""
Generate slim static JSON files in frontend/public/data/ from backend/data/ and backend/sfu_scheduler.db
so the frontend can run all-in-one on Vercel with CDN-hosted course & prerequisite data.
"""
import json
import sqlite3
from pathlib import Path


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    backend_data = repo_root / "backend" / "data"
    db_path = repo_root / "backend" / "sfu_scheduler.db"
    out_dir = repo_root / "frontend" / "public" / "data"
    out_dir.mkdir(parents=True, exist_ok=True)

    all_depts: set[str] = set()

    for src in sorted(backend_data.glob("*_all_courses.json")):
        with open(src, encoding="utf-8") as f:
            raw_courses = json.load(f)

        slim = []
        for c in raw_courses:
            info = c.get("info") or {}
            dept = info.get("dept")
            if dept:
                all_depts.add(dept)

            entry: dict = {
                "info": {
                    k: info[k]
                    for k in ("dept", "number", "section", "title", "units", "type")
                    if info.get(k) not in (None, "")
                },
            }
            instructors = c.get("instructor") or []
            if instructors and isinstance(instructors, list) and instructors[0].get("name"):
                entry["instructor"] = [{"name": instructors[0]["name"]}]

            sched = c.get("courseSchedule") or []
            if sched:
                entry["courseSchedule"] = [
                    {
                        k: s[k]
                        for k in ("days", "startTime", "endTime", "campus", "roomNumber")
                        if s.get(k) not in (None, "")
                    }
                    for s in sched
                ]

            if c.get("enrollmentData"):
                entry["enrollmentData"] = c["enrollmentData"]

            slim.append(entry)

        dst = out_dir / src.name
        dst.write_text(json.dumps(slim, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
        print(f"Wrote {dst.relative_to(repo_root)} ({len(slim)} sections)")

    depts_dst = out_dir / "departments.json"
    depts_dst.write_text(json.dumps(sorted(all_depts), separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {depts_dst.relative_to(repo_root)} ({len(all_depts)} departments)")

    conn = sqlite3.connect(db_path)
    prereq_rows = []
    for cid, dept, number, title, credits, prereq_raw, prereq_logic in conn.execute(
        "SELECT id, dept, number, title, credits, prerequisites_raw, prerequisites_logic FROM courses ORDER BY id"
    ):
        prereq_rows.append(
            {
                "course_id": cid,
                "dept": dept,
                "number": number,
                "title": title,
                "credits": credits,
                "prerequisites": prereq_raw or "",
                "prerequisites_logic": json.loads(prereq_logic) if prereq_logic else None,
            }
        )
    conn.close()

    prereq_dst = out_dir / "prerequisites.json"
    prereq_dst.write_text(json.dumps(prereq_rows, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {prereq_dst.relative_to(repo_root)} ({len(prereq_rows)} courses)")


if __name__ == "__main__":
    main()
