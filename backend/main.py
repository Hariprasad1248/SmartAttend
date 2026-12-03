import os
import random
import math
from datetime import date
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from dotenv import load_dotenv
from supabase import create_client, Client
from google import genai

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

if not SUPABASE_URL or not SUPABASE_KEY:
    raise RuntimeError("Missing SUPABASE_URL or SUPABASE_KEY in backend/.env")

supabase: Client = create_client(SUPABASE_URL, SUPABASE_KEY)
gemini_client = genai.Client(api_key=GEMINI_API_KEY) if GEMINI_API_KEY else None

app = FastAPI(title="SmartAttend AI — Multi-Class 7-Period Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==================== PYDANTIC SCHEMAS ====================

class LoginRequest(BaseModel):
    user_id: str
    password: str
    role: str  # "student" | "teacher" | "hod" | "admin"


class CreateClassRequest(BaseModel):
    dept: str
    year: int
    section: str
    admin_id: str


class AdminAddStudentRequest(BaseModel):
    dept: str
    year: int
    section: str
    reg_no: str
    student_name: str
    password: str


class AdminAddTeacherRequest(BaseModel):
    dept: str
    year: int
    section: str
    teacher_id: str
    teacher_name: str
    password: str


class FaceRegisterRequest(BaseModel):
    reg_no: str
    students_table: str
    descriptor: list[float]


class SessionStartRequest(BaseModel):
    dept: str
    year: int
    section: str
    period_number: int
    session_name: str
    teacher_name: str


class SessionEndRequest(BaseModel):
    dept: str
    year: int
    section: str
    session_number: int


class AttendanceMarkRequest(BaseModel):
    reg_no: str
    dept: str
    year: int
    section: str
    otp: str
    face_descriptor: list[float]
    simulate_campus_wifi: bool = True


class AIQueryRequest(BaseModel):
    prompt: str
    dept: str
    year: int
    section: str


# ==================== HELPERS ====================

def get_class_meta(dept: str, year: int, section: str) -> dict:
    res = (
        supabase.table("classes")
        .select("*")
        .eq("dept", dept.strip().upper())
        .eq("year", int(year))
        .eq("section", section.strip().upper())
        .execute()
    )
    if not res.data:
        raise HTTPException(
            status_code=404,
            detail=f"Class {dept} Year {year} Sec {section} not found. Ask Admin to create it first."
        )
    return res.data[0]


def euclidean_distance(vec1: list[float], vec2: list[float]) -> float:
    if not vec1 or not vec2 or len(vec1) != len(vec2):
        return 999.0
    return math.sqrt(sum((float(a) - float(b)) ** 2 for a, b in zip(vec1, vec2)))


def face_matches(stored_desc: list[float], live_desc: list[float], threshold: float = 0.38) -> tuple[bool, float]:
    dist = euclidean_distance(stored_desc, live_desc)
    return (dist <= threshold, round(dist, 4))


# ==================== AUTHENTICATION ====================

@app.get("/")
def health_check():
    return {"status": "online", "service": "SmartAttend AI 7-Period Backend"}


@app.post("/auth/login")
def login_user(data: LoginRequest):
    uid = data.user_id.strip()
    pwd = data.password.strip()
    role = data.role.strip().lower()

    if role == "admin":
        res = supabase.table("admin").select("*").eq("id", uid).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="Admin ID not found.")
        admin_user = res.data[0]
        if str(admin_user.get("password", "")).strip() != pwd:
            raise HTTPException(status_code=401, detail="Incorrect Admin password.")
        return {
            "message": f"Welcome, {admin_user['name']}!",
            "user": {"id": admin_user["id"], "name": admin_user["name"], "role": "admin"},
        }

    if role == "hod":
        res = supabase.table("hod").select("*").eq("id", uid).execute()
        if not res.data:
            raise HTTPException(status_code=404, detail="HOD ID not found.")
        hod_user = res.data[0]
        if str(hod_user.get("password", "")).strip() != pwd:
            raise HTTPException(status_code=401, detail="Incorrect HOD password.")
        return {
            "message": f"Welcome, {hod_user['hod_name']}!",
            "user": {
                "id": hod_user["id"],
                "name": hod_user["hod_name"],
                "role": "hod",
                "dept": hod_user["dept"],
            },
        }

    classes = supabase.table("classes").select("*").execute().data or []

    if role == "teacher":
        # Check class-specific teachers tables first
        for cls in classes:
            t_res = supabase.table(cls["teachers_table"]).select("*").eq("id", uid).execute()
            if t_res.data:
                t = t_res.data[0]
                if str(t.get("password", "")).strip() != pwd:
                    raise HTTPException(status_code=401, detail="Incorrect Teacher password.")
                return {
                    "message": f"Welcome, {t['teacher_name']}!",
                    "user": {
                        "id": t["id"],
                        "name": t["teacher_name"],
                        "role": "teacher",
                        "dept": cls["dept"],
                        "year": cls["year"],
                        "section": cls["section"],
                        "tables": cls,
                    },
                }
        # Fallback to global dept_teachers table
        dt_res = supabase.table("dept_teachers").select("*").eq("id", uid).execute()
        if dt_res.data:
            t = dt_res.data[0]
            if str(t.get("password", "")).strip() != pwd:
                raise HTTPException(status_code=401, detail="Incorrect Teacher password.")
            return {
                "message": f"Welcome, {t['teacher_name']}!",
                "user": {
                    "id": t["id"],
                    "name": t["teacher_name"],
                    "role": "teacher",
                    "dept": t["dept"],
                },
            }
        raise HTTPException(status_code=404, detail="Teacher ID not found.")

    # Student Login across created class students tables
    for cls in classes:
        s_res = supabase.table(cls["students_table"]).select("*").eq("reg_no", uid).execute()
        if s_res.data:
            stu = s_res.data[0]
            if str(stu.get("password", "")).strip() != pwd:
                raise HTTPException(status_code=401, detail="Incorrect Student password.")
            return {
                "message": f"Welcome, {stu['student_name']}!",
                "user": {
                    "id": stu["reg_no"],
                    "name": stu["student_name"],
                    "role": "student",
                    "dept": cls["dept"],
                    "year": cls["year"],
                    "section": cls["section"],
                    "tables": cls,
                },
            }

    raise HTTPException(status_code=404, detail="Student Register Number not found in any class.")


# ==================== ADMIN: CLASSES, STUDENTS & TEACHERS ====================

@app.get("/departments")
def get_departments():
    res = supabase.table("departments").select("*").order("dept").execute()
    return res.data or []


@app.get("/admin/classes")
def get_classes(dept: Optional[str] = None):
    query = supabase.table("classes").select("*")
    if dept and dept.upper() != "ALL":
        query = query.eq("dept", dept.upper())
    res = query.order("dept").order("year").order("section").execute()
    return res.data or []

@app.get("/hod/teachers")
def get_hod_department_teachers(dept: str):
    clean_dept = dept.strip().upper()
    dept_teachers = (
        supabase.table("dept_teachers")
        .select("id, teacher_name, dept, face_id, created_at")
        .eq("dept", clean_dept)
        .order("id")
        .execute()
        .data or []
    )
    classes = (
        supabase.table("classes")
        .select("*")
        .eq("dept", clean_dept)
        .execute()
        .data or []
    )

    # Map each teacher to the specific classes/sections they are assigned to
    teacher_assignments = {}
    for cls in classes:
        cls_teachers = supabase.table(cls["teachers_table"]).select("id").execute().data or []
        for ct in cls_teachers:
            teacher_assignments.setdefault(ct["id"], []).append(
                f"Year {cls['year']} - Sec {cls['section']}"
            )

    for t in dept_teachers:
        t["assigned_classes"] = teacher_assignments.get(t["id"], ["Unassigned"])

    return dept_teachers

@app.post("/admin/create-class")
def create_class(data: CreateClassRequest):
    dept = data.dept.strip().upper()
    sec = data.section.strip().upper()
    if not dept or not sec:
        raise HTTPException(status_code=400, detail="Department and Section are required.")

    rpc_res = supabase.rpc(
        "create_class_and_tables",
        {
            "p_dept": dept,
            "p_year": int(data.year),
            "p_section": sec,
            "p_admin_id": data.admin_id,
        },
    ).execute()

    return {
        "message": f"Created {dept} Year {data.year} Sec {sec} with 4 dedicated tables!",
        "tables": rpc_res.data,
    }


@app.post("/admin/add-student")
def add_student_to_class(data: AdminAddStudentRequest):
    cls = get_class_meta(data.dept, data.year, data.section)
    tbl = cls["students_table"]
    regno = data.reg_no.strip()
    name = data.student_name.strip()
    pwd = data.password.strip()

    if not regno or not name or not pwd:
        raise HTTPException(status_code=400, detail="RegNo, Student Name, and Password are required.")

    existing = supabase.table(tbl).select("reg_no").eq("reg_no", regno).execute()
    if existing.data:
        raise HTTPException(status_code=409, detail=f"{regno} already exists in {tbl}.")

    supabase.table(tbl).insert({
        "reg_no": regno,
        "student_name": name,
        "year": int(data.year),
        "dept": cls["dept"],
        "section": cls["section"],
        "password": pwd,
    }).execute()

    return {"message": f"Student {name} ({regno}) added to {tbl}."}


@app.post("/admin/add-teacher")
def add_teacher_to_class(data: AdminAddTeacherRequest):
    cls = get_class_meta(data.dept, data.year, data.section)
    tbl = cls["teachers_table"]
    tid = data.teacher_id.strip()
    name = data.teacher_name.strip()
    pwd = data.password.strip()

    if not tid or not name or not pwd:
        raise HTTPException(status_code=400, detail="Teacher ID, Name, and Password are required.")

    # Upsert into global dept_teachers as well
    supabase.table("dept_teachers").upsert({
        "id": tid,
        "teacher_name": name,
        "dept": cls["dept"],
        "password": pwd,
    }).execute()

    existing = supabase.table(tbl).select("id").eq("id", tid).execute()
    if existing.data:
        raise HTTPException(status_code=409, detail=f"Teacher {tid} is already assigned to {tbl}.")

    supabase.table(tbl).insert({
        "id": tid,
        "teacher_name": name,
        "dept": cls["dept"],
        "section": cls["section"],
        "password": pwd,
    }).execute()

    return {"message": f"Teacher {name} ({tid}) assigned to {tbl}."}


# ==================== CLASS DATA, FACE ENROLLMENT & 7-PERIOD ATTENDANCE ====================

@app.get("/class/overview")
def get_class_overview(dept: str, year: int, section: str, target_date: Optional[str] = None):
    cls = get_class_meta(dept, year, section)
    query_date = target_date or date.today().isoformat()

    students = supabase.table(cls["students_table"]).select("*").order("reg_no").execute().data or []
    sessions = (
        supabase.table(cls["sessions_table"])
        .select("*")
        .eq("date", query_date)
        .order("period_number")
        .execute()
        .data or []
    )
    attendance = (
        supabase.table(cls["attendance_table"])
        .select("*")
        .eq("date", query_date)
        .order("reg_no")
        .execute()
        .data or []
    )

    active_session = next((s for s in reversed(sessions) if s.get("is_active")), None)

    return {
        "class_meta": cls,
        "date": query_date,
        "students": students,
        "sessions": sessions,
        "attendance": attendance,
        "active_session": active_session,
    }


@app.post("/student/register-face")
def register_student_face(data: FaceRegisterRequest):
    if not data.descriptor or len(data.descriptor) < 64:
        raise HTTPException(status_code=400, detail="Invalid face descriptor captured.")

    tbl = data.students_table
    all_students = supabase.table(tbl).select("reg_no,student_name,face_id").execute().data or []
    for other in all_students:
        if other["reg_no"] != data.reg_no and other.get("face_id"):
            matched, _ = face_matches(other["face_id"], data.descriptor, threshold=0.38)
            if matched:
                raise HTTPException(
                    status_code=409,
                    detail=f"Duplicate Face Blocked: Face belongs to {other['student_name']} ({other['reg_no']})."
                )

    res = supabase.table(tbl).update({"face_id": data.descriptor}).eq("reg_no", data.reg_no).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="Student not found in class table.")

    return {"message": "Face ID registered successfully!"}


@app.post("/session/start")
def start_period_session(data: SessionStartRequest):
    try:
        cls = get_class_meta(data.dept, data.year, data.section)
        sessions_tbl = cls["sessions_table"]
        students_tbl = cls["students_table"]
        attendance_tbl = cls["attendance_table"]
        today_str = date.today().isoformat()

        if not (1 <= int(data.period_number) <= 7):
            raise HTTPException(status_code=400, detail="Period number must be between 1 and 7.")

        # Deactivate any currently open session in this class
        supabase.table(sessions_tbl).update({"is_active": False}).eq("is_active", True).execute()

        students = supabase.table(students_tbl).select("reg_no,student_name").execute().data or []
        total_students = len(students)

        # Ensure every student in this class has a daily 7-period row in attendance_<class> for today
        for stu in students:
            existing_att = (
                supabase.table(attendance_tbl)
                .select("id")
                .eq("reg_no", stu["reg_no"])
                .eq("date", today_str)
                .execute()
            )
            if not existing_att.data:
                supabase.table(attendance_tbl).insert({
                    "reg_no": stu["reg_no"],
                    "student_name": stu["student_name"],
                    "date": today_str,
                    "total_periods": 7,
                    "present": 0,
                    "absent": 0,
                }).execute()

        otp_code = str(random.randint(100000, 999999))
        new_session = {
            "period_number": int(data.period_number),
            "session_name": data.session_name.strip(),
            "date": today_str,
            "teacher": data.teacher_name.strip(),
            "year": cls["year"],
            "dept": cls["dept"],
            "section": cls["section"],
            "total_students": total_students,
            "present": 0,
            "absent": total_students,
            "otp": otp_code,
            "is_active": True,
        }

        res = supabase.table(sessions_tbl).insert(new_session).execute()
        if not res.data:
            raise HTTPException(status_code=500, detail="Failed to create period session.")

        return {"message": f"Period {data.period_number} session started!", "session": res.data[0]}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Session start error: {str(exc)}")


@app.post("/session/end")
def end_period_session(data: SessionEndRequest):
    cls = get_class_meta(data.dept, data.year, data.section)
    sessions_tbl = cls["sessions_table"]
    attendance_tbl = cls["attendance_table"]
    today_str = date.today().isoformat()

    sess_res = (
        supabase.table(sessions_tbl)
        .select("*")
        .eq("session_number", data.session_number)
        .execute()
    )
    if sess_res.data:
        sess = sess_res.data[0]
        p_col = f"period_{sess['period_number']}"

        # Mark any student still '-' for this period as 'A' (Absent)
        att_rows = supabase.table(attendance_tbl).select("*").eq("date", today_str).execute().data or []
        for row in att_rows:
            if row.get(p_col) == "-":
                row[p_col] = "A"
            p_count = sum(1 for i in range(1, 8) if row.get(f"period_{i}") == "P")
            a_count = sum(1 for i in range(1, 8) if row.get(f"period_{i}") == "A")
            supabase.table(attendance_tbl).update({
                p_col: row[p_col],
                "present": p_count,
                "absent": a_count,
            }).eq("id", row["id"]).execute()

    supabase.table(sessions_tbl).update({"is_active": False}).eq("session_number", data.session_number).execute()
    return {"message": "Period session ended and unmarked students recorded as Absent (A)."}


@app.post("/attendance/mark")
def mark_student_attendance(data: AttendanceMarkRequest):
    if not data.simulate_campus_wifi:
        raise HTTPException(status_code=403, detail="Wi-Fi Verification Failed: Connect to Campus Wi-Fi.")

    cls = get_class_meta(data.dept, data.year, data.section)
    students_tbl = cls["students_table"]
    sessions_tbl = cls["sessions_table"]
    attendance_tbl = cls["attendance_table"]
    today_str = date.today().isoformat()

    # 1. Verify active session & OTP
    sess_res = (
        supabase.table(sessions_tbl)
        .select("*")
        .eq("is_active", True)
        .order("session_number", desc=True)
        .limit(1)
        .execute()
    )
    if not sess_res.data:
        raise HTTPException(status_code=400, detail="No active period session in your class right now.")

    active_sess = sess_res.data[0]
    if str(active_sess["otp"]).strip() != str(data.otp).strip():
        raise HTTPException(status_code=401, detail="Invalid OTP: Does not match active period OTP.")

    # 2. Verify student & Face ID
    stu_res = supabase.table(students_tbl).select("*").eq("reg_no", data.reg_no).execute()
    if not stu_res.data:
        raise HTTPException(status_code=404, detail="Student not found in this class.")

    student = stu_res.data[0]
    if not student.get("face_id"):
        raise HTTPException(status_code=400, detail="Face ID not registered yet. Complete one-time setup first.")

    matched, dist = face_matches(student["face_id"], data.face_descriptor, threshold=0.38)
    if not matched:
        raise HTTPException(
            status_code=401,
            detail=f"Face Verification Failed (Distance: {dist} > 0.38). Proxy attempt blocked!"
        )

    # 3. Mark 'P' in period_1..period_7 for today
    p_num = int(active_sess["period_number"])
    p_col = f"period_{p_num}"

    att_res = (
        supabase.table(attendance_tbl)
        .select("*")
        .eq("reg_no", data.reg_no)
        .eq("date", today_str)
        .execute()
    )
    if not att_res.data:
        row = {
            "reg_no": data.reg_no,
            "student_name": student["student_name"],
            "date": today_str,
            "total_periods": 7,
            "present": 0,
            "absent": 0,
        }
        ins = supabase.table(attendance_tbl).insert(row).execute()
        att_row = ins.data[0]
    else:
        att_row = att_res.data[0]

    if att_row.get(p_col) == "P":
        raise HTTPException(status_code=409, detail=f"Attendance already marked Present (P) for Period {p_num}.")

    att_row[p_col] = "P"
    p_count = sum(1 for i in range(1, 8) if att_row.get(f"period_{i}") == "P")
    a_count = sum(1 for i in range(1, 8) if att_row.get(f"period_{i}") == "A")

    supabase.table(attendance_tbl).update({
        p_col: "P",
        "present": p_count,
        "absent": a_count,
    }).eq("id", att_row["id"]).execute()

    # 4. Update session present/absent counters
    new_sess_present = int(active_sess.get("present", 0)) + 1
    total_stu = int(active_sess.get("total_students", new_sess_present))
    new_sess_absent = max(0, total_stu - new_sess_present)

    supabase.table(sessions_tbl).update({
        "present": new_sess_present,
        "absent": new_sess_absent,
    }).eq("session_number", active_sess["session_number"]).execute()

    return {
        "message": f"Period {p_num} Marked Present (P) for {student['student_name']}! (Face Distance: {dist})"
    }


# ==================== GEMINI AI ASSISTANT ====================

@app.post("/ai/query")
def query_gemini_assistant(data: AIQueryRequest):
    cls = get_class_meta(data.dept, data.year, data.section)
    today_str = date.today().isoformat()
    att_rows = (
        supabase.table(cls["attendance_table"])
        .select("*")
        .eq("date", today_str)
        .order("reg_no")
        .execute()
        .data or []
    )

    lines = []
    for r in att_rows:
        periods_str = " ".join([f"P{i}:{r.get(f'period_{i}', '-')}" for i in range(1, 8)])
        lines.append(
            f"- {r['reg_no']} | {r['student_name']} | {periods_str} | Present: {r['present']}/7 | Absent: {r['absent']}"
        )

    context = "\n".join(lines) if lines else "No attendance rows recorded yet for today."
    prompt = (
        f"You are SmartAttend AI for {cls['dept']} Year {cls['year']} Section {cls['section']} (Date: {today_str}).\n"
        f"7-PERIOD ATTENDANCE SHEET:\n{context}\n\n"
        f"Question: {data.prompt}\n"
        f"Answer concisely and accurately based on the 7-period data."
    )

    if not gemini_client:
        return {"reply": "GEMINI_API_KEY missing in backend/.env."}

    for model_name in ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-1.5-flash"]:
        try:
            resp = gemini_client.models.generate_content(model=model_name, contents=prompt)
            if resp and resp.text:
                return {"reply": resp.text.strip()}
        except Exception:
            continue

    return {"reply": f"Local 7-Period Summary ({today_str}):\n{context}"}