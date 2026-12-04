import os
import json
import math
import time
import random
import urllib.request
import urllib.error
from datetime import datetime
from typing import List, Optional, Dict, Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").strip()
SUPABASE_KEY = os.getenv("SUPABASE_KEY", "").strip()
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError("SUPABASE_URL and SUPABASE_KEY must be set in backend/.env")

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)

app = FastAPI(title="SmartAttend AI Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Tuned for multi-angle & glasses tolerance with @vladmandic/face-api 128-d descriptors
FACE_MATCH_THRESHOLD = 0.54
ACTIVE_SESSIONS: Dict[str, Dict[str, Any]] = {}


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def make_slug(dept: str, year: Any, section: str) -> str:
    clean_dept = "".join(ch.lower() if ch.isalnum() else "_" for ch in str(dept or "")).strip("_")
    while "__" in clean_dept:
        clean_dept = clean_dept.replace("__", "_")
    return f"{clean_dept}_{str(year).strip()}_{str(section or '').strip().lower()}"


def euclidean_distance(vec1: List[float], vec2: List[float]) -> float:
    if not vec1 or not vec2 or len(vec1) != len(vec2):
        return float("inf")
    return math.sqrt(sum((float(a) - float(b)) ** 2 for a, b in zip(vec1, vec2)))


def normalize_face_samples(raw_face: Any) -> List[List[float]]:
    """Normalizes single 128-d vector or list of 128-d vectors into List[List[float]]."""
    if not raw_face:
        return []
    if isinstance(raw_face, str):
        try:
            raw_face = json.loads(raw_face)
        except Exception:
            return []
    if isinstance(raw_face, list) and len(raw_face) > 0:
        if isinstance(raw_face[0], (int, float)):
            return [[float(x) for x in raw_face]]
        if isinstance(raw_face[0], list):
            return [[float(x) for x in sample] for sample in raw_face if isinstance(sample, list)]
    return []


def _enrich_class_obj(row: Dict[str, Any]) -> Dict[str, Any]:
    dept = str(row.get("dept") or "").strip()
    year = int(row.get("year") or 1)
    section = str(row.get("section") or "A").strip()
    slug = row.get("slug") or make_slug(dept, year, section)
    return {
        **row,
        "dept": dept,
        "year": year,
        "section": section,
        "slug": slug,
        "students_table": row.get("students_table") or f"{slug}_students",
        "teachers_table": row.get("teachers_table") or f"{slug}_teachers",
        "sessions_table": row.get("sessions_table") or f"{slug}_sessions",
        "attendance_table": row.get("attendance_table") or f"{slug}_attendance",
    }


def _get_all_classes() -> List[Dict[str, Any]]:
    try:
        rows = supabase.table("classes").select("*").execute().data or []
        return [_enrich_class_obj(r) for r in rows]
    except Exception:
        return []


def _find_class(dept: str, year: Any, section: str) -> Dict[str, Any]:
    slug = make_slug(dept, year, section)
    for c in _get_all_classes():
        if c["slug"] == slug:
            return c
    return _enrich_class_obj({"dept": dept, "year": year, "section": section, "slug": slug})


def _read_table_safe(table_name: str, order_col: Optional[str] = None) -> List[Dict[str, Any]]:
    try:
        q = supabase.table(table_name).select("*")
        if order_col:
            q = q.order(order_col, desc=False)
        return q.execute().data or []
    except Exception:
        return []


def _run_rpc_sql(sql_text: str) -> bool:
    for rpc_name in ("exec_sql", "run_sql", "execute_sql"):
        try:
            supabase.rpc(rpc_name, {"sql": sql_text}).execute()
            return True
        except Exception:
            try:
                supabase.rpc(rpc_name, {"query": sql_text}).execute()
                return True
            except Exception:
                continue
    return False


def _ensure_class_tables(cls: Dict[str, Any]) -> None:
    students_tbl = cls["students_table"]
    teachers_tbl = cls["teachers_table"]
    sessions_tbl = cls["sessions_table"]
    attendance_tbl = cls["attendance_table"]

    ddl_sql = f"""
    CREATE TABLE IF NOT EXISTS public.{students_tbl} (
        reg_no TEXT PRIMARY KEY,
        student_name TEXT NOT NULL,
        password TEXT NOT NULL,
        face_id JSONB
    );
    CREATE TABLE IF NOT EXISTS public.{teachers_tbl} (
        teacher_id TEXT PRIMARY KEY,
        teacher_name TEXT NOT NULL,
        password TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS public.{sessions_tbl} (
        session_number INT PRIMARY KEY,
        period_number INT NOT NULL,
        session_name TEXT NOT NULL,
        teacher TEXT,
        total_students INT DEFAULT 0,
        present INT DEFAULT 0,
        absent INT DEFAULT 0,
        date TEXT
    );
    CREATE TABLE IF NOT EXISTS public.{attendance_tbl} (
        id SERIAL PRIMARY KEY,
        reg_no TEXT NOT NULL,
        student_name TEXT,
        date TEXT,
        period_1 TEXT DEFAULT '-',
        period_2 TEXT DEFAULT '-',
        period_3 TEXT DEFAULT '-',
        period_4 TEXT DEFAULT '-',
        period_5 TEXT DEFAULT '-',
        period_6 TEXT DEFAULT '-',
        period_7 TEXT DEFAULT '-'
    );
    GRANT ALL PRIVILEGES ON TABLE public.{students_tbl} TO anon, authenticated, service_role;
    GRANT ALL PRIVILEGES ON TABLE public.{teachers_tbl} TO anon, authenticated, service_role;
    GRANT ALL PRIVILEGES ON TABLE public.{sessions_tbl} TO anon, authenticated, service_role;
    GRANT ALL PRIVILEGES ON TABLE public.{attendance_tbl} TO anon, authenticated, service_role;
    GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
    """
    _run_rpc_sql(ddl_sql)


# ---------------------------------------------------------------------------
# Health Check & Strict Role-Based Authentication
# ---------------------------------------------------------------------------

@app.get("/")
def root():
    return {"status": "ok", "service": "SmartAttend AI Backend"}


@app.post("/auth/login")
@app.post("/api/auth/login")
async def login(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}

    role = str(body.get("role") or "student").strip().lower()
    password = str(body.get("password") or "").strip()
    user_id = str(
        body.get("user_id")
        or body.get("id")
        or body.get("username")
        or body.get("reg_no")
        or ""
    ).strip()

    if not user_id or not password:
        raise HTTPException(status_code=400, detail="ID and password are required.")

    all_classes = _get_all_classes()

    # 1. Admin Login -> `admin` table
    if role == "admin":
        rows = _read_table_safe("admin")
        for r in rows:
            if str(r.get("id") or "").strip().lower() == user_id.lower():
                if str(r.get("password") or "").strip() == password:
                    user_obj = {
                        "id": str(r["id"]).strip(),
                        "name": r.get("name") or "College Admin Staff",
                        "role": "admin",
                    }
                    return {"status": "success", "user": user_obj, "role": "admin"}
                raise HTTPException(status_code=401, detail="Invalid Admin password.")
        raise HTTPException(status_code=401, detail="Invalid Admin ID or password.")

    # 2. HOD Login -> `hod` table
    if role == "hod":
        rows = _read_table_safe("hod")
        for r in rows:
            if str(r.get("id") or "").strip().lower() == user_id.lower():
                if str(r.get("password") or "").strip() == password:
                    user_obj = {
                        "id": str(r["id"]).strip(),
                        "name": r.get("hod_name") or r.get("name") or user_id,
                        "dept": r.get("dept") or "",
                        "role": "hod",
                    }
                    return {"status": "success", "user": user_obj, "role": "hod"}
                raise HTTPException(status_code=401, detail="Invalid HOD password.")
        raise HTTPException(status_code=401, detail="Invalid HOD ID or password.")

    # 3. Teacher Login -> `dept_teachers` table
    if role == "teacher":
        rows = _read_table_safe("dept_teachers")
        for r in rows:
            tid = str(r.get("id") or r.get("teacher_id") or "").strip()
            if tid.lower() == user_id.lower():
                if str(r.get("password") or "").strip() == password:
                    dept_val = r.get("dept") or ""
                    yr_val = r.get("year")
                    sec_val = r.get("section")
                    matched_cls = None
                    if dept_val and yr_val and sec_val:
                        matched_cls = _find_class(dept_val, yr_val, sec_val)
                    elif dept_val:
                        dept_classes = [c for c in all_classes if c["dept"].lower() == dept_val.lower()]
                        if dept_classes:
                            matched_cls = dept_classes[0]

                    user_obj = {
                        "id": tid,
                        "name": r.get("teacher_name") or r.get("name") or tid,
                        "dept": dept_val,
                        "year": yr_val,
                        "section": sec_val,
                        "role": "teacher",
                        "tables": matched_cls,
                    }
                    return {"status": "success", "user": user_obj, "role": "teacher"}
                raise HTTPException(status_code=401, detail="Invalid Teacher password.")
        raise HTTPException(status_code=401, detail="Invalid Teacher ID or password.")

    # 4. Student Login -> search each class's `<slug>_students` table
    if role == "student":
        for cls in all_classes:
            stu_rows = _read_table_safe(cls["students_table"])
            for s in stu_rows:
                reg = str(s.get("reg_no") or s.get("roll_no") or s.get("id") or "").strip()
                if reg.lower() == user_id.lower():
                    if str(s.get("password") or "").strip() == password:
                        user_obj = {
                            "id": reg,
                            "name": s.get("student_name") or s.get("name") or reg,
                            "dept": cls["dept"],
                            "year": cls["year"],
                            "section": cls["section"],
                            "role": "student",
                            "tables": cls,
                        }
                        return {"status": "success", "user": user_obj, "role": "student"}
                    raise HTTPException(status_code=401, detail="Invalid Student password.")
        raise HTTPException(status_code=401, detail="Invalid Register Number or password.")

    raise HTTPException(status_code=400, detail="Unsupported role.")


# ---------------------------------------------------------------------------
# Metadata & HOD Faculty Routes
# ---------------------------------------------------------------------------

@app.get("/departments")
def get_departments():
    rows = _read_table_safe("departments")
    if rows:
        return rows
    return [{"dept": "AI&DS"}, {"dept": "CSE"}, {"dept": "IT"}, {"dept": "ECE"}]


@app.get("/admin/classes")
def get_admin_classes(dept: Optional[str] = None):
    classes = _get_all_classes()
    if dept:
        classes = [c for c in classes if c["dept"].lower() == dept.strip().lower()]
    return classes


@app.get("/hod/teachers")
def get_hod_teachers(dept: Optional[str] = None):
    rows = _read_table_safe("dept_teachers")
    if dept:
        rows = [r for r in rows if str(r.get("dept") or "").strip().lower() == dept.strip().lower()]

    normalized = []
    for r in rows:
        assigned = r.get("assigned_classes")
        if not assigned:
            if r.get("dept") and r.get("year") and r.get("section"):
                assigned = [f"{r['dept']} • Yr {r['year']} • Sec {r['section']}"]
            else:
                assigned = []
        normalized.append({
            **r,
            "id": r.get("id") or r.get("teacher_id"),
            "teacher_name": r.get("teacher_name") or r.get("name") or "",
            "assigned_classes": assigned,
        })
    return normalized


# ---------------------------------------------------------------------------
# Admin Setup Routes (Create Class, Add Student, Add Teacher, Add HOD)
# ---------------------------------------------------------------------------

@app.post("/admin/create-class")
async def admin_create_class(request: Request):
    body = await request.json()
    dept = str(body.get("dept") or "").strip()
    year = int(body.get("year") or 1)
    section = str(body.get("section") or "A").strip().upper()
    admin_id = str(body.get("admin_id") or "admin").strip()

    if not dept:
        raise HTTPException(status_code=400, detail="Department is required.")

    slug = make_slug(dept, year, section)
    existing = [c for c in _get_all_classes() if c["slug"] == slug]
    if existing:
        raise HTTPException(status_code=400, detail=f"Class {dept} Year {year} Sec {section} already exists.")

    students_tbl = f"{slug}_students"
    teachers_tbl = f"{slug}_teachers"
    sessions_tbl = f"{slug}_sessions"
    attendance_tbl = f"{slug}_attendance"

    class_payload = {
        "dept": dept,
        "year": year,
        "section": section,
        "slug": slug,
        "students_table": students_tbl,
        "teachers_table": teachers_tbl,
        "sessions_table": sessions_tbl,
        "attendance_table": attendance_tbl,
        "created_by": admin_id,
    }

    try:
        supabase.table("classes").insert(class_payload).execute()
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to create class: {str(e)}")

    _ensure_class_tables(_enrich_class_obj(class_payload))

    return {"status": "success", "class": class_payload}


@app.post("/admin/add-student")
async def admin_add_student(request: Request):
    body = await request.json()
    dept = str(body.get("dept") or "").strip()
    year = int(body.get("year") or 1)
    section = str(body.get("section") or "A").strip()
    reg_no = str(body.get("reg_no") or "").strip()
    student_name = str(body.get("student_name") or body.get("name") or "").strip()
    password = str(body.get("password") or "").strip()
    face_id = body.get("face_id")

    if not reg_no or not student_name or not password:
        raise HTTPException(status_code=400, detail="Register number, student name, and password are required.")

    cls = _find_class(dept, year, section)
    students_tbl = cls["students_table"]

    record = {
        "reg_no": reg_no,
        "student_name": student_name,
        "password": password,
        "face_id": face_id,
    }

    # Ensure table exists & has proper grants if RPC is available
    _ensure_class_tables(cls)

    try:
        existing = supabase.table(students_tbl).select("reg_no").eq("reg_no", reg_no).execute().data or []
        if existing:
            supabase.table(students_tbl).update(record).eq("reg_no", reg_no).execute()
        else:
            supabase.table(students_tbl).insert(record).execute()
        return {"status": "success", "message": f"Student {student_name} ({reg_no}) enrolled."}
    except Exception as e:
        err_msg = str(e)
        if "42501" in err_msg or "permission denied" in err_msg.lower():
            raise HTTPException(
                status_code=500,
                detail=(
                    f"Permission denied on '{students_tbl}'. Run in Supabase SQL Editor: "
                    f"GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;"
                ),
            )
        raise HTTPException(
            status_code=500,
            detail=f"Database error on '{students_tbl}': {err_msg}",
        )


@app.post("/admin/add-teacher")
async def admin_add_teacher(request: Request):
    body = await request.json()
    dept = str(body.get("dept") or "").strip()
    year = int(body.get("year") or 1)
    section = str(body.get("section") or "A").strip()
    teacher_id = str(body.get("teacher_id") or body.get("id") or "").strip()
    teacher_name = str(body.get("teacher_name") or body.get("name") or "").strip()
    password = str(body.get("password") or "").strip()

    if not teacher_id or not teacher_name or not password:
        raise HTTPException(status_code=400, detail="Teacher ID, name, and password are required.")

    class_label = f"{dept} • Yr {year} • Sec {section}"

    try:
        existing = supabase.table("dept_teachers").select("*").eq("id", teacher_id).execute().data or []
        if existing:
            prev_classes = existing[0].get("assigned_classes") or []
            if class_label not in prev_classes:
                prev_classes.append(class_label)
            supabase.table("dept_teachers").update({
                "teacher_name": teacher_name,
                "dept": dept,
                "year": year,
                "section": section,
                "password": password,
                "assigned_classes": prev_classes,
            }).eq("id", teacher_id).execute()
        else:
            try:
                supabase.table("dept_teachers").insert({
                    "id": teacher_id,
                    "teacher_name": teacher_name,
                    "dept": dept,
                    "year": year,
                    "section": section,
                    "password": password,
                    "assigned_classes": [class_label],
                }).execute()
            except Exception:
                supabase.table("dept_teachers").insert({
                    "id": teacher_id,
                    "teacher_name": teacher_name,
                    "dept": dept,
                    "password": password,
                }).execute()
        return {"status": "success", "message": f"Teacher {teacher_name} assigned to {class_label}."}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to assign teacher: {str(e)}")


@app.post("/admin/add-hod")
async def admin_add_hod(request: Request):
    body = await request.json()
    dept = str(body.get("dept") or "").strip()
    hod_id = str(body.get("id") or "").strip()
    name = str(body.get("name") or body.get("hod_name") or "").strip()
    password = str(body.get("password") or "").strip()

    if not dept or not hod_id or not name or not password:
        raise HTTPException(status_code=400, detail="Department, HOD ID, name, and password are required.")

    try:
        existing_dept = supabase.table("hod").select("*").eq("dept", dept).execute().data or []
        if existing_dept and str(existing_dept[0].get("id")) != hod_id:
            existing_name = existing_dept[0].get("hod_name") or existing_dept[0].get("name") or existing_dept[0].get("id")
            raise HTTPException(status_code=400, detail=f"Department {dept} already has an assigned HOD ({existing_name}).")

        existing_id = supabase.table("hod").select("*").eq("id", hod_id).execute().data or []
        if existing_id:
            try:
                supabase.table("hod").update({"hod_name": name, "dept": dept, "password": password}).eq("id", hod_id).execute()
            except Exception:
                supabase.table("hod").update({"name": name, "dept": dept, "password": password}).eq("id", hod_id).execute()
        else:
            try:
                supabase.table("hod").insert({"id": hod_id, "hod_name": name, "dept": dept, "password": password}).execute()
            except Exception:
                supabase.table("hod").insert({"id": hod_id, "name": name, "dept": dept, "password": password}).execute()
        return {"status": "success", "message": f"HOD {name} ({hod_id}) authorized for {dept}."}
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to register HOD: {str(e)}")


# ---------------------------------------------------------------------------
# Class Overview (Matches App.jsx `overview` Structure)
# ---------------------------------------------------------------------------

def _build_class_overview(dept: str, year: Any, section: str) -> Dict[str, Any]:
    today_str = datetime.now().strftime("%Y-%m-%d")
    cls = _find_class(dept, year, section)

    students = _read_table_safe(cls["students_table"])
    sessions = _read_table_safe(cls["sessions_table"], order_col="session_number")
    raw_att = _read_table_safe(cls["attendance_table"])

    today_att_map: Dict[str, Dict[str, Any]] = {}
    for row in raw_att:
        r_date = str(row.get("date") or today_str)
        if r_date.startswith(today_str):
            reg = str(row.get("reg_no") or "")
            if reg:
                today_att_map[reg] = row

    attendance_matrix = []
    for idx, stu in enumerate(students):
        reg = str(stu.get("reg_no") or "")
        att_row = today_att_map.get(reg, {})
        p_count = 0
        a_count = 0
        period_fields = {}
        for p in range(1, 8):
            val = att_row.get(f"period_{p}") or "-"
            period_fields[f"period_{p}"] = val
            if val == "P":
                p_count += 1
            elif val == "A":
                a_count += 1

        attendance_matrix.append({
            "id": att_row.get("id") or (idx + 1),
            "reg_no": reg,
            "student_name": stu.get("student_name") or stu.get("name") or reg,
            **period_fields,
            "total_periods": p_count + a_count,
            "present": p_count,
            "absent": a_count,
        })

    active_sess = ACTIVE_SESSIONS.get(cls["slug"])
    if active_sess:
        p_col = f"period_{active_sess['period_number']}"
        live_present = sum(1 for r in attendance_matrix if r.get(p_col) == "P")
        active_sess["present"] = live_present
        active_sess["total_students"] = len(students)

    return {
        "date": today_str,
        "dept": cls["dept"],
        "year": cls["year"],
        "section": cls["section"],
        "slug": cls["slug"],
        "students": students,
        "sessions": sessions,
        "attendance": attendance_matrix,
        "active_session": active_sess,
    }


@app.get("/class/overview")
def get_class_overview(dept: str, year: int, section: str):
    return _build_class_overview(dept, year, section)


# ---------------------------------------------------------------------------
# Teacher Session Control (Start & End Period)
# ---------------------------------------------------------------------------

@app.post("/session/start")
async def start_session(request: Request):
    body = await request.json()
    dept = str(body.get("dept") or "").strip()
    year = int(body.get("year") or 1)
    section = str(body.get("section") or "A").strip()
    period_number = int(body.get("period_number") or 1)
    session_name = str(body.get("session_name") or f"Period {period_number}").strip()
    teacher_name = str(body.get("teacher_name") or "Faculty").strip()

    cls = _find_class(dept, year, section)
    students = _read_table_safe(cls["students_table"])
    existing_sessions = _read_table_safe(cls["sessions_table"], order_col="session_number")
    next_sess_num = (max([int(s.get("session_number") or 0) for s in existing_sessions]) + 1) if existing_sessions else 1

    otp_code = str(random.randint(100000, 999999))
    session_obj = {
        "session_number": next_sess_num,
        "period_number": period_number,
        "session_name": session_name,
        "teacher": teacher_name,
        "otp": otp_code,
        "total_students": len(students),
        "present": 0,
        "absent": len(students),
        "date": datetime.now().strftime("%Y-%m-%d"),
    }

    ACTIVE_SESSIONS[cls["slug"]] = session_obj

    try:
        supabase.table(cls["sessions_table"]).insert({
            "session_number": next_sess_num,
            "period_number": period_number,
            "session_name": session_name,
            "teacher": teacher_name,
            "total_students": len(students),
            "present": 0,
            "absent": len(students),
            "date": session_obj["date"],
        }).execute()
    except Exception:
        pass

    return {"status": "success", "session": session_obj}


@app.post("/session/end")
async def end_session(request: Request):
    body = await request.json()
    dept = str(body.get("dept") or "").strip()
    year = int(body.get("year") or 1)
    section = str(body.get("section") or "A").strip()
    session_number = body.get("session_number")

    cls = _find_class(dept, year, section)
    active_sess = ACTIVE_SESSIONS.pop(cls["slug"], None)
    today_str = datetime.now().strftime("%Y-%m-%d")

    if active_sess:
        period_num = int(active_sess["period_number"])
        p_col = f"period_{period_num}"
        students = _read_table_safe(cls["students_table"])
        raw_att = _read_table_safe(cls["attendance_table"])
        today_att = {
            str(r.get("reg_no")): r
            for r in raw_att
            if str(r.get("date") or today_str).startswith(today_str)
        }

        present_count = 0
        for stu in students:
            reg = str(stu.get("reg_no") or "")
            existing = today_att.get(reg)
            if existing and existing.get(p_col) == "P":
                present_count += 1
            else:
                if existing:
                    try:
                        supabase.table(cls["attendance_table"]).update({p_col: "A"}).eq("reg_no", reg).eq("date", today_str).execute()
                    except Exception:
                        supabase.table(cls["attendance_table"]).update({p_col: "A"}).eq("reg_no", reg).execute()
                else:
                    row_data = {
                        "reg_no": reg,
                        "student_name": stu.get("student_name") or reg,
                        "date": today_str,
                        p_col: "A",
                    }
                    try:
                        supabase.table(cls["attendance_table"]).insert(row_data).execute()
                    except Exception:
                        row_data.pop("date", None)
                        supabase.table(cls["attendance_table"]).insert(row_data).execute()

        absent_count = max(0, len(students) - present_count)
        target_sess_num = session_number or active_sess["session_number"]
        try:
            supabase.table(cls["sessions_table"]).update({
                "total_students": len(students),
                "present": present_count,
                "absent": absent_count,
            }).eq("session_number", target_sess_num).execute()
        except Exception:
            pass

    return {"status": "success", "message": "Period ended and remaining students marked absent."}


# ---------------------------------------------------------------------------
# Student Face Registration Fallback & Live Attendance Marking
# ---------------------------------------------------------------------------

@app.post("/student/register-face")
async def student_register_face(request: Request):
    body = await request.json()
    reg_no = str(body.get("reg_no") or "").strip()
    students_table = str(body.get("students_table") or "").strip()
    descriptor = body.get("descriptor")

    if not reg_no or not students_table or not descriptor:
        raise HTTPException(status_code=400, detail="Register number, class table, and face descriptor are required.")

    try:
        supabase.table(students_table).update({"face_id": descriptor}).eq("reg_no", reg_no).execute()
        return {"status": "success", "message": "Live Face ID registered successfully!"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save Face ID: {str(e)}")


@app.post("/attendance/mark")
async def mark_attendance(request: Request):
    body = await request.json()
    reg_no = str(body.get("reg_no") or "").strip()
    dept = str(body.get("dept") or "").strip()
    year = int(body.get("year") or 1)
    section = str(body.get("section") or "A").strip()
    otp = str(body.get("otp") or "").strip()
    live_descriptor = body.get("face_descriptor") or []
    liveness_verified = bool(body.get("liveness_verified"))
    campus_wifi = bool(body.get("simulate_campus_wifi", True))

    if not campus_wifi:
        raise HTTPException(status_code=403, detail="Campus Wi-Fi verification failed. Connect to Campus Wi-Fi.")

    if not liveness_verified:
        raise HTTPException(status_code=403, detail="Anti-spoofing liveness check failed. Please blink naturally.")

    cls = _find_class(dept, year, section)
    active_sess = ACTIVE_SESSIONS.get(cls["slug"])
    if not active_sess:
        raise HTTPException(status_code=400, detail="No active class session running right now.")

    if str(active_sess["otp"]) != otp:
        raise HTTPException(status_code=400, detail="Invalid 6-digit Period OTP.")

    stu_rows = supabase.table(cls["students_table"]).select("*").eq("reg_no", reg_no).execute().data or []
    if not stu_rows:
        raise HTTPException(status_code=404, detail="Student profile not found in class roster.")

    student = stu_rows[0]
    stored_samples = normalize_face_samples(student.get("face_id"))
    if not stored_samples:
        raise HTTPException(status_code=400, detail="Face ID not enrolled for this student.")

    best_dist = min(euclidean_distance(live_descriptor, sample) for sample in stored_samples)
    if best_dist > FACE_MATCH_THRESHOLD:
        raise HTTPException(
            status_code=401,
            detail=f"Face verification failed (distance {round(best_dist, 3)} > {FACE_MATCH_THRESHOLD}).",
        )

    period_num = int(active_sess["period_number"])
    p_col = f"period_{period_num}"
    today_str = datetime.now().strftime("%Y-%m-%d")

    raw_att = _read_table_safe(cls["attendance_table"])
    existing = next(
        (r for r in raw_att if str(r.get("reg_no")) == reg_no and str(r.get("date") or today_str).startswith(today_str)),
        None,
    )

    if existing and existing.get(p_col) == "P":
        return {"status": "already_marked", "message": f"Period {period_num} attendance already marked!"}

    if existing:
        try:
            supabase.table(cls["attendance_table"]).update({p_col: "P"}).eq("reg_no", reg_no).eq("date", today_str).execute()
        except Exception:
            supabase.table(cls["attendance_table"]).update({p_col: "P"}).eq("reg_no", reg_no).execute()
    else:
        insert_row = {
            "reg_no": reg_no,
            "student_name": student.get("student_name") or reg_no,
            "date": today_str,
            p_col: "P",
        }
        try:
            supabase.table(cls["attendance_table"]).insert(insert_row).execute()
        except Exception:
            insert_row.pop("date", None)
            supabase.table(cls["attendance_table"]).insert(insert_row).execute()

    updated_overview = _build_class_overview(dept, year, section)
    present_now = sum(1 for r in updated_overview["attendance"] if r.get(p_col) == "P")
    total_now = len(updated_overview["students"])
    absent_now = max(0, total_now - present_now)

    active_sess["present"] = present_now
    active_sess["absent"] = absent_now
    active_sess["total_students"] = total_now

    try:
        supabase.table(cls["sessions_table"]).update({
            "present": present_now,
            "absent": absent_now,
            "total_students": total_now,
        }).eq("session_number", active_sess["session_number"]).execute()
    except Exception:
        pass

    return {
        "status": "success",
        "message": f"Verified! Period {period_num} attendance marked Present for {student.get('student_name')}.",
    }


# ---------------------------------------------------------------------------
# Gemini AI Assistant (/ai/query) Synchronized with Live Class Overview
# ---------------------------------------------------------------------------

@app.post("/ai/query")
async def ai_query(request: Request):
    try:
        body = await request.json()
    except Exception:
        body = {}

    prompt = str(body.get("prompt") or body.get("query") or "").strip()
    dept = str(body.get("dept") or "AI&DS").strip()
    year = int(body.get("year") or 2)
    section = str(body.get("section") or "A").strip()

    if not prompt:
        return {"reply": "Please enter a question about today's attendance."}

    ov = _build_class_overview(dept, year, section)
    total_students = len(ov["students"])
    active_sess = ov.get("active_session")
    sessions = ov.get("sessions") or []

    if active_sess:
        p_col = f"period_{active_sess['period_number']}"
    elif sessions:
        p_col = f"period_{sessions[-1]['period_number']}"
    else:
        p_col = "period_1"

    present_count = sum(1 for r in ov["attendance"] if r.get(p_col) == "P")
    absent_count = max(0, total_students - present_count)
    rate = round((present_count / total_students) * 100, 1) if total_students > 0 else 0.0

    reply_text = None
    if GEMINI_API_KEY:
        system_context = (
            f"You are SmartAttend AI Assistant for {dept} Year {year} Section {section} on {ov['date']}. "
            f"Live Class Metrics: Total Students = {total_students}, Present = {present_count}, "
            f"Absent = {absent_count}, Attendance Rate = {rate}%, Sessions Conducted Today = {len(sessions)}. "
            f"PRIVACY RULE: Never reveal individual student names or register numbers; only share aggregate counts and analytical insights."
        )
        payload = {
            "contents": [
                {
                    "role": "user",
                    "parts": [{"text": f"{system_context}\n\nTeacher Question: {prompt}"}],
                }
            ]
        }

        for model_name in ("gemini-3.5-flash-lite", "gemini-2.5-flash", "gemini-2.0-flash"):
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={GEMINI_API_KEY}"
            for attempt in range(2):
                try:
                    req = urllib.request.Request(
                        url,
                        data=json.dumps(payload).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=15) as resp:
                        result = json.loads(resp.read().decode("utf-8"))
                        candidates = result.get("candidates", [])
                        if candidates:
                            parts = candidates[0].get("content", {}).get("parts", [])
                            if parts:
                                reply_text = parts[0].get("text", "").strip()
                    if reply_text:
                        break
                except urllib.error.HTTPError as e:
                    if e.code in (429, 503) and attempt == 0:
                        time.sleep(1.5)
                        continue
                    break
                except Exception:
                    break
            if reply_text:
                break

    if not reply_text:
        reply_text = (
            f"Class Attendance Summary ({dept} • Yr {year} • Sec {section} • {ov['date']}):\n"
            f"• Total Enrolled: {total_students}\n"
            f"• Present: {present_count} ({rate}%)\n"
            f"• Absent: {absent_count}\n"
            f"• Sessions Conducted: {len(sessions)}"
        )

    return {"reply": reply_text}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)