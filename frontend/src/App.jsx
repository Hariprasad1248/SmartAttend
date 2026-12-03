import React, { useState, useEffect, useRef } from 'react';
import * as faceapi from '@vladmandic/face-api';
import {
  Wifi, WifiOff, ShieldCheck, Camera, KeyRound,
  LogOut, Play, Square, Users, Sparkles,
  Clock, Send, GraduationCap, UserCheck,
  RefreshCw, ScanFace, Lock, LogIn, Award, PlusCircle, Layers, ChevronDown
} from 'lucide-react';

const API_BASE = 'http://127.0.0.1:8000';
const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';

export default function App() {
  // Authenticated User State
  const [authUser, setAuthUser] = useState(null);

  // Login Role Tabs: 'student' (default) | 'teacher' | 'hod' | 'admin'
  const [loginRoleTab, setLoginRoleTab] = useState('student');
  const [studentIdInput, setStudentIdInput] = useState('');
  const [studentPwdInput, setStudentPwdInput] = useState('');
  const [teacherIdInput, setTeacherIdInput] = useState('');
  const [teacherPwdInput, setTeacherPwdInput] = useState('');
  const [hodIdInput, setHodIdInput] = useState('');
  const [hodPwdInput, setHodPwdInput] = useState('');
  const [adminIdInput, setAdminIdInput] = useState('');
  const [adminPwdInput, setAdminPwdInput] = useState('');
  const [submittingRole, setSubmittingRole] = useState(null);
  const [authError, setAuthError] = useState('');

  // Global Departments & Created Classes
  const [departments, setDepartments] = useState([]);
  const [classesList, setClassesList] = useState([]);
  const [selectedClass, setSelectedClass] = useState(null);

  // HOD Navigation State ('classes' | 'teachers')
  const [hodTab, setHodTab] = useState('classes');
  const [hodTeachers, setHodTeachers] = useState([]);

  // Admin Form States
  const [newClassDept, setNewClassDept] = useState('AI&DS');
  const [newClassYear, setNewClassYear] = useState(2);
  const [newClassSec, setNewClassSec] = useState('A');
  const [targetClassSlug, setTargetClassSlug] = useState('');
  const [stuRegNo, setStuRegNo] = useState('');
  const [stuName, setStuName] = useState('');
  const [stuPwd, setStuPwd] = useState('');
  const [tchId, setTchId] = useState('');
  const [tchName, setTchName] = useState('');
  const [tchPwd, setTchPwd] = useState('');
  const [adminMsg, setAdminMsg] = useState(null);

  // Teacher / HOD Class Overview State
  const [overview, setOverview] = useState(null);
  const [liveSession, setLiveSession] = useState(null); // Immediate OTP state for Teacher
  const [periodNumber, setPeriodNumber] = useState(1);
  const [sessionName, setSessionName] = useState('AD301 - Foundations of AI & Data Science');
  const [sessionError, setSessionError] = useState('');
  const [loading, setLoading] = useState(false);

  // Student Security & Face Recognition State
  const [campusWifi, setCampusWifi] = useState(true);
  const [enteredOtp, setEnteredOtp] = useState('');
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [scanningFace, setScanningFace] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const videoRef = useRef(null);

  // Gemini AI Assistant State
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResponse, setAiResponse] = useState(
    'Connected to Gemini AI. Switch classes below to inspect 7-period attendance or ask questions.'
  );

  // 1. Load Face-API Neural Models
  useEffect(() => {
    const loadModels = async () => {
      try {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
          faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
          faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
        ]);
        setModelsLoaded(true);
      } catch (err) {
        console.error('Face model load error:', err);
      }
    };
    loadModels();
  }, []);

  // 2. Fetch Departments, Created Classes & HOD Teachers after Login
  const fetchClassesAndDepts = async (userObj = authUser) => {
    try {
      const deptParam =
        userObj?.role === 'hod' || (userObj?.role === 'teacher' && !userObj?.tables)
          ? `?dept=${encodeURIComponent(userObj.dept)}`
          : '';

      const requests = [
        fetch(`${API_BASE}/departments`),
        fetch(`${API_BASE}/admin/classes${deptParam}`),
      ];
      if (userObj?.role === 'hod' && userObj?.dept) {
        requests.push(fetch(`${API_BASE}/hod/teachers?dept=${encodeURIComponent(userObj.dept)}`));
      }

      const responses = await Promise.all(requests);
      const deptData = await responses[0].json();
      const clsData = await responses[1].json();

      if (Array.isArray(deptData)) setDepartments(deptData);
      if (Array.isArray(clsData)) {
        setClassesList(clsData);
        if (!selectedClass && clsData.length > 0) {
          const userMatch = clsData.find(
            (c) =>
              c.dept === userObj?.dept &&
              c.year === userObj?.year &&
              c.section === userObj?.section
          );
          setSelectedClass(userMatch || clsData[0]);
        }
      }

      if (responses[2]) {
        const tchData = await responses[2].json();
        if (Array.isArray(tchData)) setHodTeachers(tchData);
      }
    } catch (err) {
      console.error('Error loading classes:', err);
    }
  };

  // 3. Fetch Selected Class Overview (Students, Sessions, 7-Period Attendance)
  const fetchClassOverview = async (cls = selectedClass) => {
    if (!cls) return;
    try {
      const params = new URLSearchParams({
        dept: cls.dept,
        year: String(cls.year),
        section: cls.section,
      });
      const res = await fetch(`${API_BASE}/class/overview?${params.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setOverview(data);
        setLiveSession(data.active_session || null);
      }
    } catch (err) {
      console.error('Overview fetch error:', err);
    }
  };

  useEffect(() => {
    if (authUser) {
      fetchClassesAndDepts(authUser);
    }
  }, [authUser]);

  useEffect(() => {
    if (authUser && selectedClass) {
      fetchClassOverview(selectedClass);
    }
  }, [authUser, selectedClass]);

  // ==================== WEBCAM & FACE HELPERS ====================

  const startWebcam = async () => {
    setFeedback(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
      if (videoRef.current) videoRef.current.srcObject = stream;
      setCameraActive(true);
    } catch {
      setFeedback({ type: 'error', msg: 'Camera access denied. Enable webcam permissions.' });
    }
  };

  const stopWebcam = () => {
    if (videoRef.current?.srcObject) {
      videoRef.current.srcObject.getTracks().forEach((t) => t.stop());
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  };

  const captureFaceDescriptor = async () => {
    if (!modelsLoaded) throw new Error('Face AI models still loading. Wait 3 seconds.');
    if (!videoRef.current || !cameraActive) throw new Error('Turn on the camera first.');

    const detection = await faceapi
      .detectSingleFace(videoRef.current, new faceapi.TinyFaceDetectorOptions())
      .withFaceLandmarks()
      .withFaceDescriptor();

    if (!detection) throw new Error('No face detected! Look straight into the camera.');
    return Array.from(detection.descriptor);
  };

  // ==================== LOGIN & LOGOUT ====================

  const handleSwitchTab = (tab) => {
    setAuthError('');
    setSubmittingRole(null);
    setLoginRoleTab(tab);
  };

  const handleLogin = async (e, roleType) => {
    e.preventDefault();
    setAuthError('');
    setSubmittingRole(roleType);

    const creds = {
      student: { user_id: studentIdInput, password: studentPwdInput, role: 'student' },
      teacher: { user_id: teacherIdInput, password: teacherPwdInput, role: 'teacher' },
      hod: { user_id: hodIdInput, password: hodPwdInput, role: 'hod' },
      admin: { user_id: adminIdInput, password: adminPwdInput, role: 'admin' },
    }[roleType];

    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.detail || 'Login failed.');
      } else {
        setAuthUser(data.user);
        if (data.user.tables) {
          setSelectedClass(data.user.tables);
        }
      }
    } catch {
      setAuthError('Cannot reach backend server on port 8000.');
    } finally {
      setSubmittingRole(null);
    }
  };

  const handleLogout = () => {
    stopWebcam();
    setAuthUser(null);
    setSelectedClass(null);
    setOverview(null);
    setLiveSession(null);
    setEnteredOtp('');
    setFeedback(null);
    setAuthError('');
    setSessionError('');
  };

  // ==================== ADMIN ACTIONS ====================

  const handleAdminCreateClass = async () => {
    setAdminMsg(null);
    try {
      const res = await fetch(`${API_BASE}/admin/create-class`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dept: newClassDept,
          year: Number(newClassYear),
          section: newClassSec,
          admin_id: authUser.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAdminMsg({ type: 'error', text: data.detail || 'Failed to create class.' });
      } else {
        setAdminMsg({ type: 'success', text: data.message });
        await fetchClassesAndDepts(authUser);
      }
    } catch {
      setAdminMsg({ type: 'error', text: 'Backend connection error.' });
    }
  };

  const handleAdminAddStudent = async (e) => {
    e.preventDefault();
    setAdminMsg(null);
    const cls = classesList.find((c) => c.slug === targetClassSlug);
    if (!cls) {
      setAdminMsg({ type: 'error', text: 'Please select a created class first.' });
      return;
    }

    const res = await fetch(`${API_BASE}/admin/add-student`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dept: cls.dept,
        year: cls.year,
        section: cls.section,
        reg_no: stuRegNo,
        student_name: stuName,
        password: stuPwd,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAdminMsg({ type: 'error', text: data.detail });
    } else {
      setAdminMsg({ type: 'success', text: data.message });
      setStuRegNo('');
      setStuName('');
      setStuPwd('');
    }
  };

  const handleAdminAddTeacher = async (e) => {
    e.preventDefault();
    setAdminMsg(null);
    const cls = classesList.find((c) => c.slug === targetClassSlug);
    if (!cls) {
      setAdminMsg({ type: 'error', text: 'Please select a created class first.' });
      return;
    }

    const res = await fetch(`${API_BASE}/admin/add-teacher`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dept: cls.dept,
        year: cls.year,
        section: cls.section,
        teacher_id: tchId,
        teacher_name: tchName,
        password: tchPwd,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAdminMsg({ type: 'error', text: data.detail });
    } else {
      setAdminMsg({ type: 'success', text: data.message });
      setTchId('');
      setTchName('');
      setTchPwd('');
    }
  };

  // ==================== TEACHER SESSION ACTIONS ====================

  const handleStartSession = async () => {
    if (!selectedClass) return;
    setLoading(true);
    setSessionError('');
    try {
      const res = await fetch(`${API_BASE}/session/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dept: selectedClass.dept,
          year: selectedClass.year,
          section: selectedClass.section,
          period_number: Number(periodNumber),
          session_name: sessionName,
          teacher_name: authUser.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSessionError(data.detail || 'Could not generate OTP.');
      } else if (data.session) {
        // Immediately render OTP below Start Class button
        setLiveSession(data.session);
        await fetchClassOverview(selectedClass);
      }
    } catch {
      setSessionError('Backend server unreachable on port 8000.');
    } finally {
      setLoading(false);
    }
  };

  const handleEndSession = async () => {
    const active = liveSession || overview?.active_session;
    if (!selectedClass || !active) return;
    setLoading(true);
    try {
      await fetch(`${API_BASE}/session/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dept: selectedClass.dept,
          year: selectedClass.year,
          section: selectedClass.section,
          session_number: active.session_number,
        }),
      });
      setLiveSession(null);
      await fetchClassOverview(selectedClass);
    } finally {
      setLoading(false);
    }
  };

  const handleAskAI = async (customPrompt) => {
    const q = customPrompt || aiPrompt;
    if (!q.trim() || !selectedClass) return;
    setAiLoading(true);
    setAiPrompt('');
    setAiResponse('Analyzing 7-period attendance sheet with Gemini AI...');
    try {
      const res = await fetch(`${API_BASE}/ai/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: q,
          dept: selectedClass.dept,
          year: selectedClass.year,
          section: selectedClass.section,
        }),
      });
      const data = await res.json();
      setAiResponse(data.reply || 'No response.');
    } catch {
      setAiResponse('Error reaching Gemini AI endpoint.');
    } finally {
      setAiLoading(false);
    }
  };

  // ==================== STUDENT FACE & ATTENDANCE ACTIONS ====================

  const studentProfile =
    authUser?.role === 'student'
      ? overview?.students?.find((s) => s.reg_no === authUser.id)
      : null;

  const studentTodayAttendance =
    authUser?.role === 'student'
      ? overview?.attendance?.find((a) => a.reg_no === authUser.id)
      : null;

  const isFaceRegistered =
    studentProfile && Array.isArray(studentProfile.face_id) && studentProfile.face_id.length > 0;

  const handleRegisterFace = async () => {
    if (!selectedClass) return;
    setScanningFace(true);
    setFeedback(null);
    try {
      const descriptor = await captureFaceDescriptor();
      const res = await fetch(`${API_BASE}/student/register-face`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reg_no: authUser.id,
          students_table: selectedClass.students_table,
          descriptor,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', msg: data.detail || 'Face registration failed.' });
      } else {
        setFeedback({ type: 'success', msg: data.message });
        await fetchClassOverview(selectedClass);
      }
    } catch (err) {
      setFeedback({ type: 'error', msg: err.message });
    } finally {
      setScanningFace(false);
    }
  };

  const handleMarkAttendance = async (e) => {
    e.preventDefault();
    if (!selectedClass) return;
    setFeedback(null);
    setLoading(true);
    setScanningFace(true);

    try {
      const liveDescriptor = await captureFaceDescriptor();
      const res = await fetch(`${API_BASE}/attendance/mark`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reg_no: authUser.id,
          dept: selectedClass.dept,
          year: selectedClass.year,
          section: selectedClass.section,
          otp: enteredOtp,
          face_descriptor: liveDescriptor,
          simulate_campus_wifi: campusWifi,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ type: 'error', msg: data.detail || 'Verification failed.' });
      } else {
        setEnteredOtp('');
        stopWebcam();
        setFeedback({ type: 'success', msg: data.message });
        await fetchClassOverview(selectedClass);
      }
    } catch (err) {
      setFeedback({ type: 'error', msg: err.message });
    } finally {
      setScanningFace(false);
      setLoading(false);
    }
  };

  const currentActiveSession = liveSession || overview?.active_session;

  // ==================== LOGIN VIEW (DEFAULT: STUDENT, BLANK INPUTS) ====================
  if (!authUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 font-sans flex flex-col justify-center px-4 py-8">
        <div className="max-w-md w-full mx-auto space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center bg-indigo-600 p-3 rounded-2xl shadow-lg shadow-indigo-600/30">
              <ShieldCheck className="w-8 h-8 text-white" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">SmartAttend AI — College Portal</h1>
            <p className="text-xs text-slate-400">Select your role above to sign in</p>
          </div>

          <div className="bg-slate-900 border border-slate-800 p-1.5 rounded-2xl grid grid-cols-4 gap-1 shadow-lg">
            <button
              type="button"
              onClick={() => handleSwitchTab('student')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                loginRoleTab === 'student'
                  ? 'bg-emerald-600 text-white shadow'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5" /> Student
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('teacher')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                loginRoleTab === 'teacher'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" /> Teacher
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('hod')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                loginRoleTab === 'hod'
                  ? 'bg-purple-600 text-white shadow'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Award className="w-3.5 h-3.5" /> HOD
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('admin')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                loginRoleTab === 'admin'
                  ? 'bg-amber-600 text-white shadow'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" /> Admin
            </button>
          </div>

          {authError && (
            <div className="bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs px-4 py-3 rounded-xl text-center">
              {authError}
            </div>
          )}

          {loginRoleTab === 'student' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
              <h2 className="font-semibold text-base mb-1">Student Login</h2>
              <p className="text-xs text-slate-400 mb-4">Enrolled by College Admin</p>
              <form onSubmit={(e) => handleLogin(e, 'student')} autoComplete="off" className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Register Number</label>
                  <input
                    type="text"
                    required
                    autoComplete="off"
                    value={studentIdInput}
                    onChange={(e) => setStudentIdInput(e.target.value)}
                    placeholder="Enter Register Number"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                    <input
                      type="password"
                      required
                      autoComplete="new-password"
                      value={studentPwdInput}
                      onChange={(e) => setStudentPwdInput(e.target.value)}
                      placeholder="Enter Password"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submittingRole === 'student'}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl flex items-center justify-center gap-2 text-sm cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {submittingRole === 'student' ? 'Signing in...' : 'Sign In as Student'}
                </button>
              </form>
            </div>
          )}

          {loginRoleTab === 'teacher' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
              <h2 className="font-semibold text-base mb-1">Teacher Login</h2>
              <p className="text-xs text-slate-400 mb-4">Authorized Class Faculty</p>
              <form onSubmit={(e) => handleLogin(e, 'teacher')} autoComplete="off" className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Teacher ID</label>
                  <input
                    type="text"
                    required
                    autoComplete="off"
                    value={teacherIdInput}
                    onChange={(e) => setTeacherIdInput(e.target.value)}
                    placeholder="Enter Teacher ID"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                    <input
                      type="password"
                      required
                      autoComplete="new-password"
                      value={teacherPwdInput}
                      onChange={(e) => setTeacherPwdInput(e.target.value)}
                      placeholder="Enter Password"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submittingRole === 'teacher'}
                  className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl flex items-center justify-center gap-2 text-sm cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {submittingRole === 'teacher' ? 'Signing in...' : 'Sign In as Teacher'}
                </button>
              </form>
            </div>
          )}

          {loginRoleTab === 'hod' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
              <h2 className="font-semibold text-base mb-1">HOD Login</h2>
              <p className="text-xs text-slate-400 mb-4">Head of Department Oversight</p>
              <form onSubmit={(e) => handleLogin(e, 'hod')} autoComplete="off" className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">HOD ID</label>
                  <input
                    type="text"
                    required
                    autoComplete="off"
                    value={hodIdInput}
                    onChange={(e) => setHodIdInput(e.target.value)}
                    placeholder="Enter HOD ID"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-purple-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                    <input
                      type="password"
                      required
                      autoComplete="new-password"
                      value={hodPwdInput}
                      onChange={(e) => setHodPwdInput(e.target.value)}
                      placeholder="Enter Password"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-purple-500"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submittingRole === 'hod'}
                  className="w-full bg-purple-600 hover:bg-purple-500 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl flex items-center justify-center gap-2 text-sm cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {submittingRole === 'hod' ? 'Signing in...' : 'Sign In as HOD'}
                </button>
              </form>
            </div>
          )}

          {loginRoleTab === 'admin' && (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
              <h2 className="font-semibold text-base mb-1">Staff Admin Login</h2>
              <p className="text-xs text-slate-400 mb-4">Create Classes & Auto-Generate Tables</p>
              <form onSubmit={(e) => handleLogin(e, 'admin')} autoComplete="off" className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Admin ID</label>
                  <input
                    type="text"
                    required
                    autoComplete="off"
                    value={adminIdInput}
                    onChange={(e) => setAdminIdInput(e.target.value)}
                    placeholder="Enter Admin ID"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Password</label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                    <input
                      type="password"
                      required
                      autoComplete="new-password"
                      value={adminPwdInput}
                      onChange={(e) => setAdminPwdInput(e.target.value)}
                      placeholder="Enter Password"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submittingRole === 'admin'}
                  className="w-full bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl flex items-center justify-center gap-2 text-sm cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  {submittingRole === 'admin' ? 'Signing in...' : 'Sign In as Admin'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ==================== AUTHENTICATED PORTAL ====================
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans">
      <header className="border-b border-slate-800 bg-slate-900/90 sticky top-0 z-10 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="bg-indigo-600 p-2 rounded-lg">
              <ShieldCheck className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-lg leading-tight">SmartAttend AI</h1>
              <p className="text-xs text-slate-400">
                {authUser.name} ({authUser.id} • {authUser.role.toUpperCase()}
                {authUser.dept ? ` • ${authUser.dept}` : ''})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {selectedClass && (
              <button
                onClick={() => fetchClassOverview(selectedClass)}
                title="Refresh Class Data"
                className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            )}

            {authUser.role === 'student' && (
              <button
                onClick={() => setCampusWifi(!campusWifi)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition cursor-pointer ${
                  campusWifi
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                    : 'bg-rose-500/10 border-rose-500/40 text-rose-400'
                }`}
              >
                {campusWifi ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                {campusWifi ? 'Campus Wi-Fi' : 'Off-Campus'}
              </button>
            )}

            <button
              onClick={handleLogout}
              className="bg-slate-800 hover:bg-rose-600/20 hover:text-rose-300 border border-slate-700 px-3 py-1.5 rounded-lg flex items-center gap-1.5 text-xs font-medium cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Logout
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6">
        {/* ================= 1. ADMIN PORTAL ================= */}
        {authUser.role === 'admin' && (
          <div className="space-y-6">
            {adminMsg && (
              <div
                className={`p-3 rounded-xl text-xs ${
                  adminMsg.type === 'success'
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-500/15 border border-rose-500/40 text-rose-300'
                }`}
              >
                {adminMsg.text}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2 text-amber-400 font-semibold text-sm">
                  <Layers className="w-4 h-4" /> 1. Create Class & Auto-Generate 4 Tables
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={newClassDept}
                    onChange={(e) => setNewClassDept(e.target.value)}
                    className="bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-2 text-xs"
                  >
                    {(departments.length ? departments : [{ dept: 'AI&DS' }, { dept: 'CSE' }, { dept: 'IT' }, { dept: 'ECE' }]).map((d) => (
                      <option key={d.dept} value={d.dept}>{d.dept}</option>
                    ))}
                  </select>
                  <select
                    value={newClassYear}
                    onChange={(e) => setNewClassYear(Number(e.target.value))}
                    className="bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-2 text-xs"
                  >
                    <option value={1}>Year 1</option>
                    <option value={2}>Year 2</option>
                    <option value={3}>Year 3</option>
                    <option value={4}>Year 4</option>
                  </select>
                  <select
                    value={newClassSec}
                    onChange={(e) => setNewClassSec(e.target.value)}
                    className="bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-2 text-xs"
                  >
                    <option value="A">Sec A</option>
                    <option value="B">Sec B</option>
                    <option value="C">Sec C</option>
                    <option value="D">Sec D</option>
                  </select>
                </div>

                <button
                  onClick={handleAdminCreateClass}
                  className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold py-2.5 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4" /> Create Class & 4 Tables
                </button>

                <div className="space-y-2 pt-3 border-t border-slate-800 max-h-72 overflow-y-auto">
                  <p className="text-xs text-slate-400">Created Classes ({classesList.length}):</p>
                  {classesList.map((c) => (
                    <div key={c.slug} className="bg-slate-950 border border-slate-800 rounded-xl p-2.5 text-[11px]">
                      <div className="font-semibold text-slate-200">
                        {c.dept} • Year {c.year} • Sec {c.section}
                      </div>
                      <div className="font-mono text-slate-400 mt-1">
                        {c.students_table}, {c.teachers_table}, {c.sessions_table}, {c.attendance_table}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <form onSubmit={handleAdminAddStudent} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 h-fit">
                <h2 className="font-semibold text-sm text-emerald-400">2. Add Student to Class Table</h2>
                <select
                  required
                  value={targetClassSlug}
                  onChange={(e) => setTargetClassSlug(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                >
                  <option value="">-- Select Target Class --</option>
                  {classesList.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.dept} Year {c.year} Sec {c.section} ({c.students_table})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  placeholder="RegNo (e.g. 720825108023)"
                  value={stuRegNo}
                  onChange={(e) => setStuRegNo(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Student Name"
                  value={stuName}
                  onChange={(e) => setStuName(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                />
                <input
                  type="password"
                  required
                  placeholder="Student Password"
                  value={stuPwd}
                  onChange={(e) => setStuPwd(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Add Student to Class
                </button>
              </form>

              <form onSubmit={handleAdminAddTeacher} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 h-fit">
                <h2 className="font-semibold text-sm text-indigo-400">3. Assign Teacher to Class Table</h2>
                <select
                  required
                  value={targetClassSlug}
                  onChange={(e) => setTargetClassSlug(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                >
                  <option value="">-- Select Target Class --</option>
                  {classesList.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.dept} Year {c.year} Sec {c.section} ({c.teachers_table})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  placeholder="Teacher ID (e.g. FAC002)"
                  value={tchId}
                  onChange={(e) => setTchId(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Teacher Name"
                  value={tchName}
                  onChange={(e) => setTchName(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                />
                <input
                  type="password"
                  required
                  placeholder="Teacher Password"
                  value={tchPwd}
                  onChange={(e) => setTchPwd(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-2.5 rounded-xl text-xs cursor-pointer"
                >
                  Assign Teacher to Class
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ================= 2. TEACHER DASHBOARD (OTP DIRECTLY BELOW START CLASS) ================= */}
        {authUser.role === 'teacher' && (
          <div className="space-y-6">
            {!selectedClass ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
                No classes created yet. Ask the Staff Admin to create a class first.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left Column: Start Class + Immediate OTP Box Below + Gemini AI */}
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Active Class: {selectedClass.dept} • Year {selectedClass.year} • Sec {selectedClass.section}
                    </h2>

                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Period Number (1 to 7)</label>
                      <select
                        value={periodNumber}
                        onChange={(e) => setPeriodNumber(Number(e.target.value))}
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                      >
                        {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                          <option key={p} value={p}>Period {p}</option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Session / Subject Name</label>
                      <input
                        type="text"
                        value={sessionName}
                        onChange={(e) => setSessionName(e.target.value)}
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm"
                      />
                    </div>

                    {/* Start Class Button Always Visible */}
                    <button
                      type="button"
                      onClick={handleStartSession}
                      disabled={loading}
                      className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl flex items-center justify-center gap-2 text-sm cursor-pointer"
                    >
                      <Play className="w-4 h-4" />
                      {loading ? 'Generating OTP...' : `Start Class (Period ${periodNumber}) & Generate OTP`}
                    </button>

                    {sessionError && (
                      <div className="bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs p-2.5 rounded-xl text-center">
                        {sessionError}
                      </div>
                    )}

                    {/* GENERATED OTP DISPLAYED DIRECTLY BELOW START CLASS */}
                    {currentActiveSession && (
                      <div className="space-y-3 pt-1">
                        <div className="bg-indigo-950/70 border border-indigo-500/50 rounded-xl p-4 text-center shadow-inner">
                          <p className="text-[11px] uppercase tracking-wider text-indigo-300 font-semibold">
                            Period {currentActiveSession.period_number} Active Class OTP
                          </p>
                          <div className="text-4xl font-mono font-extrabold tracking-widest text-white my-1.5 select-all">
                            {currentActiveSession.otp}
                          </div>
                          <p className="text-xs text-slate-300">
                            {currentActiveSession.session_name}
                          </p>
                          <p className="text-xs text-emerald-400 mt-1">
                            Present: {currentActiveSession.present} / {currentActiveSession.total_students}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={handleEndSession}
                          disabled={loading}
                          className="w-full bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 font-medium py-2 rounded-xl flex items-center justify-center gap-2 text-xs cursor-pointer"
                        >
                          <Square className="w-4 h-4" /> End Period (Mark Remaining Absent)
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Gemini AI Assistant */}
                  <div className="bg-slate-900 border border-indigo-500/30 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center gap-2 font-semibold text-sm">
                      <Sparkles className="w-4 h-4 text-indigo-400" /> Gemini AI 7-Period Assistant
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 whitespace-pre-line min-h-[100px]">
                      {aiResponse}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={aiPrompt}
                        onChange={(e) => setAiPrompt(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAskAI()}
                        placeholder="Ask about today's 7 periods..."
                        className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs"
                      />
                      <button
                        onClick={() => handleAskAI()}
                        disabled={aiLoading}
                        className="bg-indigo-600 hover:bg-indigo-500 p-2 rounded-lg text-white cursor-pointer"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right 2 Columns: Sessions Table + 7-Period Attendance Table + Bottom Class Switcher */}
                <div className="lg:col-span-2 space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="font-semibold text-sm flex items-center gap-2">
                        <Clock className="w-4 h-4 text-indigo-400" />
                        Sessions ({selectedClass.sessions_table})
                      </h2>
                      <span className="text-xs text-slate-400">Date: {overview?.date}</span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 px-2">Sess #</th>
                            <th className="py-2 px-2">Period</th>
                            <th className="py-2 px-2">Session Name</th>
                            <th className="py-2 px-2">Teacher</th>
                            <th className="py-2 px-2">Total</th>
                            <th className="py-2 px-2">Present</th>
                            <th className="py-2 px-2">Absent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {(overview?.sessions || []).map((s) => (
                            <tr key={s.session_number}>
                              <td className="py-2 px-2 font-mono">{s.session_number}</td>
                              <td className="py-2 px-2 font-semibold text-indigo-300">P{s.period_number}</td>
                              <td className="py-2 px-2">{s.session_name}</td>
                              <td className="py-2 px-2 text-slate-400">{s.teacher}</td>
                              <td className="py-2 px-2">{s.total_students}</td>
                              <td className="py-2 px-2 text-emerald-400 font-semibold">{s.present}</td>
                              <td className="py-2 px-2 text-rose-400 font-semibold">{s.absent}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="font-semibold text-sm flex items-center gap-2">
                        <Users className="w-4 h-4 text-emerald-400" />
                        7-Period Attendance ({selectedClass.attendance_table})
                      </h2>
                      <span className="text-xs text-slate-400">
                        Students: {overview?.students?.length || 0}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 px-2">RegNo</th>
                            <th className="py-2 px-2">Student Name</th>
                            {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                              <th key={p} className="py-2 px-1.5 text-center">P{p}</th>
                            ))}
                            <th className="py-2 px-2 text-center">Total</th>
                            <th className="py-2 px-2 text-center">Present</th>
                            <th className="py-2 px-2 text-center">Absent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {(overview?.attendance || []).map((row) => (
                            <tr key={row.id}>
                              <td className="py-2 px-2 font-mono text-slate-400">{row.reg_no}</td>
                              <td className="py-2 px-2 font-medium">{row.student_name}</td>
                              {[1, 2, 3, 4, 5, 6, 7].map((p) => {
                                const val = row[`period_${p}`] || '-';
                                return (
                                  <td key={p} className="py-2 px-1.5 text-center font-bold">
                                    <span
                                      className={
                                        val === 'P'
                                          ? 'text-emerald-400'
                                          : val === 'A'
                                          ? 'text-rose-400'
                                          : 'text-slate-600'
                                      }
                                    >
                                      {val}
                                    </span>
                                  </td>
                                );
                              })}
                              <td className="py-2 px-2 text-center">{row.total_periods}</td>
                              <td className="py-2 px-2 text-center text-emerald-400 font-semibold">{row.present}</td>
                              <td className="py-2 px-2 text-center text-rose-400 font-semibold">{row.absent}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="mt-4 pt-3 border-t border-slate-800 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-slate-400 mr-1">Switch Class:</span>
                      {classesList.map((cls) => {
                        const active = cls.slug === selectedClass.slug;
                        return (
                          <button
                            key={cls.slug}
                            type="button"
                            onClick={() => setSelectedClass(cls)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                              active
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            {cls.dept} • Yr {cls.year} • Sec {cls.section}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= 3. HOD PORTAL (CLASSES DROPDOWN & TEACHERS ONLY) ================= */}
        {authUser.role === 'hod' && (
          <div className="space-y-6">
            {/* HOD Top Switcher: Classes vs Teachers */}
            <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setHodTab('classes')}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                    hodTab === 'classes'
                      ? 'bg-purple-600 text-white shadow'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <Layers className="w-4 h-4" /> Classes ({classesList.length})
                </button>

                <button
                  type="button"
                  onClick={() => setHodTab('teachers')}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                    hodTab === 'teachers'
                      ? 'bg-purple-600 text-white shadow'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <UserCheck className="w-4 h-4" /> Teachers ({hodTeachers.length})
                </button>
              </div>

              {/* Dropdown of All Classes when 'Classes' is active */}
              {hodTab === 'classes' && (
                <div className="flex items-center gap-2 min-w-[260px]">
                  <label className="text-xs text-slate-400 whitespace-nowrap">Select Class:</label>
                  <div className="relative flex-1">
                    <select
                      value={selectedClass?.slug || ''}
                      onChange={(e) => {
                        const found = classesList.find((c) => c.slug === e.target.value);
                        if (found) setSelectedClass(found);
                      }}
                      className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl pl-3.5 pr-9 py-2 text-xs font-medium text-white focus:outline-none focus:border-purple-500 cursor-pointer"
                    >
                      {classesList.length === 0 && <option value="">No classes in {authUser.dept}</option>}
                      {classesList.map((cls) => (
                        <option key={cls.slug} value={cls.slug}>
                          {cls.dept} — Year {cls.year} — Section {cls.section}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3 top-2.5 pointer-events-none" />
                  </div>
                </div>
              )}
            </div>

            {hodTab === 'classes' ? (
              !selectedClass ? (
                <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
                  No classes found for department <strong>{authUser.dept}</strong> yet.
                </div>
              ) : (
                <div className="space-y-6">
                  {/* Selected Class Summary Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                      <p className="text-xs text-slate-400">Selected Class</p>
                      <p className="text-lg font-bold text-purple-400 mt-0.5">
                        {selectedClass.dept} • Year {selectedClass.year} • Sec {selectedClass.section}
                      </p>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                      <p className="text-xs text-slate-400">Enrolled Students</p>
                      <p className="text-lg font-bold text-white mt-0.5">
                        {overview?.students?.length || 0} Students
                      </p>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                      <p className="text-xs text-slate-400">Sessions Conducted Today ({overview?.date})</p>
                      <p className="text-lg font-bold text-emerald-400 mt-0.5">
                        {overview?.sessions?.length || 0} Periods
                      </p>
                    </div>
                  </div>

                  {/* Class Sessions Details */}
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                    <h2 className="font-semibold text-sm mb-3 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-purple-400" />
                      Class Sessions ({selectedClass.dept} Year {selectedClass.year} Sec {selectedClass.section})
                    </h2>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 px-2">Session #</th>
                            <th className="py-2 px-2">Period</th>
                            <th className="py-2 px-2">Subject / Session Name</th>
                            <th className="py-2 px-2">Teacher</th>
                            <th className="py-2 px-2">Total</th>
                            <th className="py-2 px-2">Present</th>
                            <th className="py-2 px-2">Absent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {(overview?.sessions || []).map((s) => (
                            <tr key={s.session_number}>
                              <td className="py-2 px-2 font-mono">{s.session_number}</td>
                              <td className="py-2 px-2 font-semibold text-purple-300">P{s.period_number}</td>
                              <td className="py-2 px-2">{s.session_name}</td>
                              <td className="py-2 px-2 text-slate-400">{s.teacher}</td>
                              <td className="py-2 px-2">{s.total_students}</td>
                              <td className="py-2 px-2 text-emerald-400 font-semibold">{s.present}</td>
                              <td className="py-2 px-2 text-rose-400 font-semibold">{s.absent}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Class 7-Period Student Attendance Details */}
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                    <h2 className="font-semibold text-sm mb-3 flex items-center gap-2">
                      <Users className="w-4 h-4 text-emerald-400" />
                      Class 7-Period Attendance Details ({overview?.date})
                    </h2>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 px-2">RegNo</th>
                            <th className="py-2 px-2">Student Name</th>
                            {[1, 2, 3, 4, 5, 6, 7].map((p) => (
                              <th key={p} className="py-2 px-1.5 text-center">P{p}</th>
                            ))}
                            <th className="py-2 px-2 text-center">Total</th>
                            <th className="py-2 px-2 text-center">Present</th>
                            <th className="py-2 px-2 text-center">Absent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {(overview?.attendance || []).map((row) => (
                            <tr key={row.id}>
                              <td className="py-2 px-2 font-mono text-slate-400">{row.reg_no}</td>
                              <td className="py-2 px-2 font-medium">{row.student_name}</td>
                              {[1, 2, 3, 4, 5, 6, 7].map((p) => {
                                const val = row[`period_${p}`] || '-';
                                return (
                                  <td key={p} className="py-2 px-1.5 text-center font-bold">
                                    <span
                                      className={
                                        val === 'P'
                                          ? 'text-emerald-400'
                                          : val === 'A'
                                          ? 'text-rose-400'
                                          : 'text-slate-600'
                                      }
                                    >
                                      {val}
                                    </span>
                                  </td>
                                );
                              })}
                              <td className="py-2 px-2 text-center">{row.total_periods}</td>
                              <td className="py-2 px-2 text-center text-emerald-400 font-semibold">{row.present}</td>
                              <td className="py-2 px-2 text-center text-rose-400 font-semibold">{row.absent}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )
            ) : (
              /* HOD TEACHERS DETAILS VIEW */
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-semibold text-base flex items-center gap-2">
                    <UserCheck className="w-5 h-5 text-purple-400" />
                    Department Teachers — {authUser.dept}
                  </h2>
                  <span className="text-xs bg-slate-800 px-3 py-1 rounded-full text-slate-300">
                    Total Faculty: {hodTeachers.length}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 uppercase">
                        <th className="py-3 px-3">Teacher ID</th>
                        <th className="py-3 px-3">Teacher Name</th>
                        <th className="py-3 px-3">Department</th>
                        <th className="py-3 px-3">Assigned Classes / Sections</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-sm">
                      {hodTeachers.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-800/40">
                          <td className="py-3 px-3 font-mono text-xs text-purple-300">{t.id}</td>
                          <td className="py-3 px-3 font-medium">{t.teacher_name}</td>
                          <td className="py-3 px-3 text-xs text-slate-400">{t.dept}</td>
                          <td className="py-3 px-3 text-xs">
                            <div className="flex flex-wrap gap-1.5">
                              {(t.assigned_classes || []).map((clsLabel, idx) => (
                                <span
                                  key={idx}
                                  className="bg-slate-800 border border-slate-700 px-2.5 py-0.5 rounded-full text-slate-200"
                                >
                                  {clsLabel}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= 4. STUDENT PORTAL ================= */}
        {authUser.role === 'student' && (
          <div className="max-w-md mx-auto space-y-5">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2">
              <div className="flex justify-between items-center">
                <div>
                  <p className="text-sm font-bold">{authUser.name}</p>
                  <p className="text-xs font-mono text-slate-400">
                    {authUser.id} • {authUser.dept} • Year {authUser.year} • Sec {authUser.section}
                  </p>
                </div>
                <div className="text-right text-xs">
                  <span className="text-emerald-400 font-bold">
                    Present: {studentTodayAttendance?.present ?? 0}/7
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1 pt-2 border-t border-slate-800 text-center text-xs">
                {[1, 2, 3, 4, 5, 6, 7].map((p) => {
                  const status = studentTodayAttendance?.[`period_${p}`] || '-';
                  return (
                    <div key={p} className="bg-slate-950 rounded-lg py-1.5">
                      <div className="text-[10px] text-slate-500">P{p}</div>
                      <div
                        className={`font-bold ${
                          status === 'P'
                            ? 'text-emerald-400'
                            : status === 'A'
                            ? 'text-rose-400'
                            : 'text-slate-600'
                        }`}
                      >
                        {status}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <form
              onSubmit={handleMarkAttendance}
              className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-base">Mark Period Attendance</h2>
                <span className="text-xs text-emerald-400">
                  {modelsLoaded ? 'Face AI Ready' : 'Loading...'}
                </span>
              </div>

              <div className="flex items-center justify-between bg-slate-950 border border-slate-800 px-3.5 py-2.5 rounded-xl text-xs">
                <span className="text-slate-400">1. Campus Wi-Fi</span>
                <span className={campusWifi ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                  {campusWifi ? 'Verified' : 'Failed'}
                </span>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">2. Enter Active Period OTP</label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    type="text"
                    maxLength={6}
                    value={enteredOtp}
                    onChange={(e) => setEnteredOtp(e.target.value)}
                    placeholder="6-Digit OTP"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm font-mono tracking-widest"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    3. Face ID ({isFaceRegistered ? 'Registered' : 'Not Registered'})
                  </span>
                  {!cameraActive ? (
                    <button
                      type="button"
                      onClick={startWebcam}
                      className="text-indigo-400 flex items-center gap-1 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" /> Open Camera
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopWebcam}
                      className="text-rose-400 cursor-pointer"
                    >
                      Stop Camera
                    </button>
                  )}
                </div>

                <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden aspect-video flex items-center justify-center">
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                  />
                  {!cameraActive && (
                    <div className="text-center text-slate-500 text-xs p-4">
                      <ScanFace className="w-8 h-8 mx-auto mb-1 text-slate-600" />
                      Open Camera to verify your face
                    </div>
                  )}
                </div>

                {!isFaceRegistered && (
                  <button
                    type="button"
                    onClick={handleRegisterFace}
                    disabled={scanningFace || !cameraActive}
                    className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold py-2 rounded-xl text-xs cursor-pointer"
                  >
                    {scanningFace ? 'Capturing...' : 'Register My Face (One-Time Setup)'}
                  </button>
                )}
              </div>

              {feedback && (
                <div
                  className={`p-3 rounded-xl text-xs ${
                    feedback.type === 'success'
                      ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                      : 'bg-rose-500/15 border border-rose-500/40 text-rose-300'
                  }`}
                >
                  {feedback.msg}
                </div>
              )}

              <button
                type="submit"
                disabled={loading || !isFaceRegistered}
                className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold py-3 rounded-xl text-sm cursor-pointer"
              >
                {scanningFace ? 'Matching Face...' : loading ? 'Verifying...' : 'Verify Face & Submit Attendance'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}