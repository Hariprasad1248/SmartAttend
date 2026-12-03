import os
import math
import random
from datetime import datetime
from typing import List, Optional, Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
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


# ==================== PYDANTIC MODELS ====================

class LoginRequest(BaseModel):
    user_id: str
    password: str
    role: str


class CreateClassRequest(BaseModel):
    dept: str
    year: int
    section: str
    admin_id: Optional[str] = None


class AddStudentRequest(BaseModel):
    dept: str
    year: int
    section: str
    reg_no: str
    student_name: str
    password: str
    face_id: Optional[Any] = None


class AddTeacherRequest(BaseModel):
    dept: str
    year: int
    section: str
    teacher_id: str
    teacher_name: str
    password: str


class HodAddRequest(BaseModel):
    dept: str
    id: str
    name: str
    password: str


class RegisterFaceRequest(BaseModel):
    reg_no: str
    students_table: str
    descriptor: Any


class StartSessionRequest(BaseModel):
    dept: str
    year: int
    section: str
    period_number: int
    session_name: str
    teacher_name: str


class EndSessionRequest(BaseModel):
    dept: str
    year: int
    section: str
    session_number: int


class MarkAttendanceRequest(BaseModel):
    reg_no: str
    dept: str
    year: int
    section: str
    otp: str
    face_descriptor: List[float]
    liveness_verified: Optional[bool] = False
    simulate_campus_wifi: bool = True


class AIQueryRequest(BaseModel):
    prompt: str
    dept: str
    year: int
    section: str


# ==================== HELPER FUNCTIONS ====================

def today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def get_class_record(dept: str, year: int, section: str) -> dict:
    clean_dept = dept.strip().upper()
    clean_sec = section.strip().upper()
    res = (
        supabase.table("classes")
        .select("*")
        .eq("dept", clean_dept)
        .eq("year", int(year))
        .eq("section", clean_sec)
        .execute()
    )
    if not res.data:
        raise HTTPException(
            status_code=404,
            detail=f"Class {clean_dept} Year {year} Section {clean_sec} not found.",
        )
    return res.data[0]


def euclidean_distance(vec1: List[float], vec2: List[float]) -> float:
    if len(vec1) != len(vec2):
        return 999.0
    return math.sqrt(sum((a - b) ** 2 for a, b in zip(vec1, vec2)))


def compute_best_face_distance(stored_face: Any, live_descriptor: List[float]) -> float:
    """
    Supports both single 128D descriptor [float, ...] and multi-angle descriptor lists
    [[float, ...], [float, ...]] so slight head tilts and glasses match accurately.
    """
    if not stored_face or not isinstance(stored_face, list):
        return 999.0

    # Multi-sample format: list of 128D vectors
    if isinstance(stored_face[0], list):
        distances = [
            euclidean_distance(sample, live_descriptor)
            for sample in stored_face
            if isinstance(sample, list) and len(sample) == len(live_descriptor)
        ]
        return min(distances) if distances else 999.0

    # Single 128D vector format
    return euclidean_distance(stored_face, live_descriptor)


def recalc_attendance_row(row: dict) -> dict:
    present = 0
    absent = 0
    for p in range(1, 8):
        val = row.get(f"period_{p}", "-")
        if val == "P":
            present += 1
        elif val == "A":
            absent += 1
    return {
        "total_periods": present + absent,
        "present": present,
        "absent": absent,
    }


# ==================== AUTH & DEPARTMENTS ====================

@app.get("/departments")
def get_departments():
    res = supabase.table("departments").select("*").execute()
    return res.data or []


@app.post("/auth/login")
def login(data: LoginRequest):
    uid = data.user_id.strip()
    pwd = data.password.strip()
    role = data.role.strip().lower()

    if role == "admin":
        res = supabase.table("admin").select("*").eq("id", uid).eq("password", pwd).execute()
        if not res.data:
            raise HTTPException(status_code=401, detail="Invalid Admin ID or Password.")
        admin = res.data[0]
        return {
            "user": {
                "id": admin["id"],
                "name": admin.get("admin_name") or admin.get("name") or "College Admin",
                "role": "admin",
            }
        }

    if role == "hod":
        res = supabase.table("hod").select("*").eq("id", uid).eq("password", pwd).execute()
        if not res.data:
            raise HTTPException(status_code=401, detail="Invalid HOD ID or Password.")
        hod = res.data[0]
        return {
            "user": {
                "id": hod["id"],
                "name": hod.get("hod_name") or "Department HOD",
                "dept": hod.get("dept"),
                "role": "hod",
            }
        }

    # Check all created classes for student or teacher
    classes_res = supabase.table("classes").select("*").execute()
    all_classes = classes_res.data or []

    if role == "teacher":
        for cls in all_classes:
            t_table = cls["teachers_table"]
            res = supabase.table(t_table).select("*").eq("id", uid).eq("password", pwd).execute()
            if res.data:
                teacher = res.data[0]
                return {
                    "user": {
                        "id": teacher["id"],
                        "name": teacher["teacher_name"],
                        "dept": cls["dept"],
                        "year": cls["year"],
                        "section": cls["section"],
                        "role": "teacher",
                        "tables": cls,
                    }
                }
        # Fallback to global dept_teachers if present
        dt_res = supabase.table("dept_teachers").select("*").eq("id", uid).eq("password", pwd).execute()
        if dt_res.data:
            dt = dt_res.data[0]
            return {
                "user": {
                    "id": dt["id"],
                    "name": dt["teacher_name"],
                    "dept": dt["dept"],
                    "role": "teacher",
                }
            }
        raise HTTPException(status_code=401, detail="Invalid Teacher ID or Password.")

    if role == "student":
        for cls in all_classes:
            s_table = cls["students_table"]
            res = supabase.table(s_table).select("*").eq("reg_no", uid).eq("password", pwd).execute()
            if res.data:
                stu = res.data[0]
                return {
                    "user": {
                        "id": stu["reg_no"],
                        "name": stu["student_name"],
                        "dept": cls["dept"],
                        "year": cls["year"],
                        "section": cls["section"],
                        "role": "student",
                        "tables": cls,
                    }
                }
        raise HTTPException(status_code=401, detail="Invalid Register Number or Password.")

    raise HTTPException(status_code=400, detail="Unsupported login role.")


# ==================== ADMIN ROUTES ====================

@app.get("/admin/classes")
def list_classes(dept: Optional[str] = None):
    query = supabase.table("classes").select("*")
    if dept:
        query = query.eq("dept", dept.strip().upper())
    res = query.order("dept").order("year").order("section").execute()
    return res.data or []


@app.post("/admin/create-class")
def admin_create_class(data: CreateClassRequest):
    clean_dept = data.dept.strip().upper()
    clean_sec = data.section.strip().upper()
    year_val = int(data.year)

    try:
        res = supabase.rpc(
            "create_class_and_tables",
            {
                "p_dept": clean_dept,
                "p_year": year_val,
                "p_section": clean_sec,
            },
        ).execute()
        return {"message": f"Class {clean_dept} Year {year_val} Sec {clean_sec} created.", "data": res.data}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not create class: {str(exc)}")


@app.post("/admin/add-student")
def admin_add_student(data: AddStudentRequest):
    cls = get_class_record(data.dept, data.year, data.section)
    s_table = cls["students_table"]
    reg_no = data.reg_no.strip()

    existing = supabase.table(s_table).select("reg_no").eq("reg_no", reg_no).execute()
    if existing.data:
        raise HTTPException(status_code=400, detail=f"Student {reg_no} already exists in this class.")

    payload = {
        "reg_no": reg_no,
        "student_name": data.student_name.strip(),
        "year": cls["year"],
        "dept": cls["dept"],
        "section": cls["section"],
        "password": data.password.strip(),
        "face_id": data.face_id if data.face_id else None,
    }
    res = supabase.table(s_table).insert(payload).execute()
    if not res.data:
        raise HTTPException(status_code=500, detail="Failed to enroll student.")

    return {"message": f"Student {data.student_name} enrolled successfully!"}


@app.post("/admin/add-teacher")
def admin_add_teacher(data: AddTeacherRequest):
    cls = get_class_record(data.dept, data.year, data.section)
    t_table = cls["teachers_table"]
    tid = data.teacher_id.strip()

    existing = supabase.table(t_table).select("id").eq("id", tid).execute()
    if existing.data:
        raise HTTPException(status_code=400, detail=f"Teacher {tid} is already assigned to this class.")

    payload = {
        "id": tid,
        "teacher_name": data.teacher_name.strip(),
        "dept": cls["dept"],
        "section": cls["section"],
        "password": data.password.strip(),
    }
    res = supabase.table(t_table).insert(payload).execute()
    if not res.data:
        raise HTTPException(status_code=500, detail="Failed to assign teacher.")

    return {"message": f"Teacher {data.teacher_name} assigned successfully!"}


@app.post("/admin/add-hod")
def admin_add_hod(data: HodAddRequest):
    try:
        clean_dept = data.dept.strip().upper()
        existing_hod = (
            supabase.table("hod")
            .select("id, hod_name")
            .eq("dept", clean_dept)
            .execute()
        )
        if existing_hod.data:
            raise HTTPException(
                status_code=400,
                detail=f"Department {clean_dept} already has an HOD ({existing_hod.data[0]['hod_name']}). Only one HOD is allowed per department.",
            )

        res = supabase.table("hod").insert({
            "id": data.id.strip(),
            "hod_name": data.name.strip(),
            "dept": clean_dept,
            "password": data.password.strip(),
        }).execute()

        if not res.data:
            raise HTTPException(status_code=500, detail="Failed to register HOD.")

        return {"message": f"HOD ({data.name}) for the {clean_dept} department registered successfully!"}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Database error: {str(exc)}")


# ==================== HOD ROUTES ====================

@app.get("/hod/teachers")
def get_hod_teachers(dept: str):
    clean_dept = dept.strip().upper()
    classes_res = supabase.table("classes").select("*").eq("dept", clean_dept).execute()
    teacher_map = {}

    for cls in (classes_res.data or []):
        t_res = supabase.table(cls["teachers_table"]).select("*").execute()
        label = f"{cls['dept']} Yr {cls['year']} Sec {cls['section']}"
        for t in (t_res.data or []):
            tid = t["id"]
            if tid not in teacher_map:
                teacher_map[tid] = {
                    "id": tid,
                    "teacher_name": t["teacher_name"],
                    "dept": clean_dept,
                    "assigned_classes": [],
                }
            if label not in teacher_map[tid]["assigned_classes"]:
                teacher_map[tid]["assigned_classes"].append(label)

    return list(teacher_map.values())


# ==================== CLASS OVERVIEW, SESSIONS & ATTENDANCE ====================

@app.get("/class/overview")
def get_class_overview(dept: str, year: int, section: str):
    cls = get_class_record(dept, year, section)
    date_today = today_str()

    students = (
        supabase.table(cls["students_table"])
        .select("*")
        .order("reg_no")
        .execute()
        .data
        or []
    )
    sessions = (
        supabase.table(cls["sessions_table"])
        .select("*")
        .eq("date", date_today)
        .order("session_number")
        .execute()
        .data
        or []
    )
    attendance = (
        supabase.table(cls["attendance_table"])
        .select("*")
        .eq("date", date_today)
        .order("reg_no")
        .execute()
        .data
        or []
    )

    active_session = next((s for s in sessions if s.get("is_active")), None)

    return {
        "date": date_today,
        "class_info": cls,
        "students": students,
        "sessions": sessions,
        "attendance": attendance,
        "active_session": active_session,
    }


@app.post("/student/register-face")
def register_student_face(data: RegisterFaceRequest):
    if not data.descriptor:
        raise HTTPException(status_code=400, detail="Valid face descriptor required.")

    res = (
        supabase.table(data.students_table)
        .update({"face_id": data.descriptor})
        .eq("reg_no", data.reg_no.strip())
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="Student record not found.")
    return {"message": "Live multi-angle Face ID registered successfully!"}


@app.post("/session/start")
def start_session(data: StartSessionRequest):
    cls = get_class_record(data.dept, data.year, data.section)
    date_today = today_str()
    period_num = int(data.period_number)

    if period_num < 1 or period_num > 7:
        raise HTTPException(status_code=400, detail="Period number must be between 1 and 7.")

    # Deactivate any currently active session in this class
    supabase.table(cls["sessions_table"]).update({"is_active": False}).eq("is_active", True).execute()

    students = supabase.table(cls["students_table"]).select("*").execute().data or []
    total_students = len(students)

    # Ensure today's attendance rows exist for every student
    existing_att = (
        supabase.table(cls["attendance_table"])
        .select("reg_no")
        .eq("date", date_today)
        .execute()
        .data
        or []
    )
    existing_reg_nos = {row["reg_no"] for row in existing_att}

    new_rows = []
    for stu in students:
        if stu["reg_no"] not in existing_reg_nos:
            new_rows.append({
                "reg_no": stu["reg_no"],
                "student_name": stu["student_name"],
                "date": date_today,
                "period_1": "-",
                "period_2": "-",
                "period_3": "-",
                "period_4": "-",
                "period_5": "-",
                "period_6": "-",
                "period_7": "-",
                "total_periods": 0,
                "present": 0,
                "absent": 0,
            })
    if new_rows:
        supabase.table(cls["attendance_table"]).insert(new_rows).execute()

    otp = f"{random.randint(100000, 999999)}"
    session_payload = {
        "period_number": period_num,
        "session_name": data.session_name.strip(),
        "date": date_today,
        "teacher": data.teacher_name.strip(),
        "year": cls["year"],
        "dept": cls["dept"],
        "section": cls["section"],
        "total_students": total_students,
        "present": 0,
        "absent": total_students,
        "otp": otp,
        "is_active": True,
    }

    res = supabase.table(cls["sessions_table"]).insert(session_payload).execute()
    if not res.data:
        raise HTTPException(status_code=500, detail="Failed to start session.")

    return {"session": res.data[0]}


@app.post("/session/end")
def end_session(data: EndSessionRequest):
    cls = get_class_record(data.dept, data.year, data.section)
    date_today = today_str()

    sess_res = (
        supabase.table(cls["sessions_table"])
        .select("*")
        .eq("session_number", data.session_number)
        .execute()
    )
    if not sess_res.data:
        raise HTTPException(status_code=404, detail="Session not found.")

    session = sess_res.data[0]
    period_col = f"period_{session['period_number']}"

    att_rows = (
        supabase.table(cls["attendance_table"])
        .select("*")
        .eq("date", date_today)
        .execute()
        .data
        or []
    )

    present_count = 0
    absent_count = 0

    for row in att_rows:
        if row.get(period_col) == "P":
            present_count += 1
        else:
            row[period_col] = "A"
            absent_count += 1
            totals = recalc_attendance_row(row)
            supabase.table(cls["attendance_table"]).update({
                period_col: "A",
                **totals,
            }).eq("id", row["id"]).execute()

    supabase.table(cls["sessions_table"]).update({
        "is_active": False,
        "present": present_count,
        "absent": absent_count,
        "total_students": present_count + absent_count,
    }).eq("session_number", data.session_number).execute()

    return {"message": "Period ended and remaining students marked absent."}


@app.post("/attendance/mark")
def mark_attendance(data: MarkAttendanceRequest):
    if not data.simulate_campus_wifi:
        raise HTTPException(status_code=403, detail="Campus Wi-Fi connection required to mark attendance.")

    if not data.liveness_verified:
        raise HTTPException(
            status_code=403,
            detail="Anti-spoofing check failed: Static photo detected. Blink naturally in front of the live camera.",
        )

    cls = get_class_record(data.dept, data.year, data.section)
    date_today = today_str()

    sess_res = (
        supabase.table(cls["sessions_table"])
        .select("*")
        .eq("date", date_today)
        .eq("is_active", True)
        .execute()
    )
    if not sess_res.data:
        raise HTTPException(status_code=400, detail="No active class session right now.")

    active_session = sess_res.data[0]
    if str(active_session["otp"]).strip() != str(data.otp).strip():
        raise HTTPException(status_code=400, detail="Invalid 6-digit Class OTP.")

    stu_res = (
        supabase.table(cls["students_table"])
        .select("*")
        .eq("reg_no", data.reg_no.strip())
        .execute()
    )
    if not stu_res.data:
        raise HTTPException(status_code=404, detail="Student not found in this class.")

    student = stu_res.data[0]
    stored_face = student.get("face_id")
    if not stored_face:
        raise HTTPException(status_code=400, detail="Face ID not enrolled for this student.")

    # Distance threshold 0.54 allows natural angles and glasses while rejecting different people
    dist = compute_best_face_distance(stored_face, data.face_descriptor)
    if dist > 0.54:
        raise HTTPException(
            status_code=401,
            detail=f"Face verification mismatch (score: {dist:.2f}). Ensure good lighting and face the camera.",
        )

    period_num = active_session["period_number"]
    period_col = f"period_{period_num}"

    att_res = (
        supabase.table(cls["attendance_table"])
        .select("*")
        .eq("reg_no", student["reg_no"])
        .eq("date", date_today)
        .execute()
    )

    if att_res.data:
        row = att_res.data[0]
        if row.get(period_col) == "P":
            return {"message": f"Attendance already marked Present for Period {period_num}."}
        row[period_col] = "P"
        totals = recalc_attendance_row(row)
        supabase.table(cls["attendance_table"]).update({
            period_col: "P",
            **totals,
        }).eq("id", row["id"]).execute()
    else:
        new_row = {
            "reg_no": student["reg_no"],
            "student_name": student["student_name"],
            "date": date_today,
            "period_1": "-",
            "period_2": "-",
            "period_3": "-",
            "period_4": "-",
            "period_5": "-",
            "period_6": "-",
            "period_7": "-",
            period_col: "P",
            "total_periods": 1,
            "present": 1,
            "absent": 0,
        }
        supabase.table(cls["attendance_table"]).insert(new_row).execute()

    # Update live session present/absent counters
    all_today = (
        supabase.table(cls["attendance_table"])
        .select("*")
        .eq("date", date_today)
        .execute()
        .data
        or []
    )
    total_stu = active_session.get("total_students") or len(all_today)
    present_now = sum(1 for r in all_today if r.get(period_col) == "P")
    absent_now = max(0, total_stu - present_now)

    supabase.table(cls["sessions_table"]).update({
        "present": present_now,
        "absent": absent_now,
    }).eq("session_number", active_session["session_number"]).execute()

    return {
        "message": f"Verified! Period {period_num} attendance marked Present for {student['student_name']}."
    }


# ==================== GEMINI AI ASSISTANT ====================

def build_local_attendance_answer(prompt: str, cls: dict, date_today: str, students: list, sessions: list, attendance: list) -> str:
    """Instant local fallback answer if Gemini servers hit a temporary 503 traffic spike."""
    q = prompt.lower()
    total = len(students)

    if not attendance:
        return f"For {cls['dept']} Year {cls['year']} Sec {cls['section']} on {date_today}: {total} students enrolled, {len(sessions)} session(s) conducted, and no attendance records marked yet."

    lines = [
        f"📊 {cls['dept']} Year {cls['year']} Sec {cls['section']} ({date_today}) — {total} Enrolled Students, {len(sessions)} Session(s):"
    ]

    if "absent" in q:
        for row in attendance:
            absent_periods = [f"P{p}" for p in range(1, 8) if row.get(f"period_{p}") == "A"]
            if absent_periods:
                lines.append(f"• {row['student_name']} ({row['reg_no']}): Absent in {', '.join(absent_periods)}")
        if len(lines) == 1:
            lines.append("• No students are marked absent so far today.")
        return "\n".join(lines)

    if "present" in q:
        for row in attendance:
            present_periods = [f"P{p}" for p in range(1, 8) if row.get(f"period_{p}") == "P"]
            if present_periods:
                lines.append(f"• {row['student_name']} ({row['reg_no']}): Present in {', '.join(present_periods)}")
        if len(lines) == 1:
            lines.append("• No students are marked present yet today.")
        return "\n".join(lines)

    for row in attendance:
        lines.append(
            f"• {row['student_name']} ({row['reg_no']}): Present {row.get('present', 0)} / {row.get('total_periods', 0)} periods"
        )
    return "\n".join(lines)


models_to_try = [
            "gemini-3.5-flash-lite",
            "gemini-3.5-flash",
            "gemini-flash-latest",
        ]

        for attempt in range(2):
            for model_name in models_to_try:
                try:
                    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={GEMINI_API_KEY}"
                    body = pyjson.dumps({
                        "contents": [{"parts": [{"text": system_context}]}]
                    }).encode("utf-8")
                    req = urllib.request.Request(
                        url,
                        data=body,
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req, timeout=20) as resp:
                        parsed = pyjson.loads(resp.read().decode("utf-8"))
                        text = (
                            parsed.get("candidates", [{}])[0]
                            .get("content", {})
                            .get("parts", [{}])[0]
                            .get("text", "")
                        )
                        if text:
                            return {"reply": text.strip()}
                except urllib.error.HTTPError as http_err:
                    # Skip deprecated/unavailable (404) or temporarily busy (429/503) models and try the next one
                    if http_err.code in (404, 429, 503):
                        continue
                    err_body = http_err.read().decode("utf-8", errors="ignore")
                    try:
                        err_msg = pyjson.loads(err_body).get("error", {}).get("message", err_body)
                    except Exception:
                        err_msg = err_body
                    return {"reply": f"Gemini API Error (HTTP {http_err.code}): {err_msg}"}
                except Exception:
                    continue
            time.sleep(1.2)

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)