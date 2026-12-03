import React, { useState, useEffect, useRef } from 'react';
import * as faceapi from '@vladmandic/face-api';
import {
  Wifi, WifiOff, ShieldCheck, Camera, KeyRound,
  LogOut, Play, Square, Users, Sparkles,
  Clock, Send, GraduationCap, UserCheck,
  RefreshCw, ScanFace, Lock, LogIn, Award, PlusCircle, Layers, ChevronDown, CheckCircle2
} from 'lucide-react';

const API_BASE = 'http://127.0.0.1:8000';
const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model';

// Eye Aspect Ratio (EAR) helper for live blink / anti-spoof detection
function getEyeAspectRatio(eyePoints) {
  const dist = (p1, p2) => Math.hypot(p1.x - p2.x, p1.y - p2.y);
  const v1 = dist(eyePoints[1], eyePoints[5]);
  const v2 = dist(eyePoints[2], eyePoints[4]);
  const h = dist(eyePoints[0], eyePoints[3]);
  return h === 0 ? 0.3 : (v1 + v2) / (2.0 * h);
}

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

  // Admin View Options Toggle ('student' as default | 'class' | 'teacher' | 'hod')
  const [adminActiveSection, setAdminActiveSection] = useState('student');

  // HOD Navigation State ('classes' | 'teachers')
  const [hodTab, setHodTab] = useState('classes');
  const [hodTeachers, setHodTeachers] = useState([]);

  // Admin Form States
  const [newClassDept, setNewClassDept] = useState('AI&DS');
  const [newClassYear, setNewClassYear] = useState(2);
  const [newClassSec, setNewClassSec] = useState('A');
  const [targetClassSlug, setTargetClassSlug] = useState('');

  // Registration Inputs
  const [stuRegNo, setStuRegNo] = useState('');
  const [stuName, setStuName] = useState('');
  const [stuPwd, setStuPwd] = useState('');
  const [adminCapturedFace, setAdminCapturedFace] = useState(null);

  const [tchId, setTchId] = useState('');
  const [tchName, setTchName] = useState('');
  const [tchPwd, setTchPwd] = useState('');

  const [hodId, setHodId] = useState('');
  const [hodName, setHodName] = useState('');
  const [hodPwd, setHodPwd] = useState('');
  const [hodDept, setHodDept] = useState('AI&DS');

  const [adminMsg, setAdminMsg] = useState(null);

  // Teacher / HOD Class Overview State
  const [overview, setOverview] = useState(null);
  const [liveSession, setLiveSession] = useState(null);
  const [periodNumber, setPeriodNumber] = useState(1);
  const [sessionName, setSessionName] = useState('AD301 - Foundations of AI & Data Science');
  const [sessionError, setSessionError] = useState('');
  const [loading, setLoading] = useState(false);

  // Student & Admin Live Face Recognition + Anti-Spoof State
  const [campusWifi, setCampusWifi] = useState(true);
  const [enteredOtp, setEnteredOtp] = useState('');
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [scanningFace, setScanningFace] = useState(false);
  const [liveFaceReady, setLiveFaceReady] = useState(false);
  const [livenessStatus, setLivenessStatus] = useState('Turn on camera and blink naturally to verify live presence');
  const [liveDescriptorBuffer, setLiveDescriptorBuffer] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const videoRef = useRef(null);
  const livenessTrackerRef = useRef({
    minEar: 1.0,
    maxEar: 0.0,
    nosePositions: [],
    blinkDetected: false,
    motionDetected: false,
  });

  // Gemini AI Assistant State
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResponse, setAiResponse] = useState(
    'Connected to Gemini AI. Ask anything about today’s sessions or student attendance.'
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

  // 2. Continuous Real-Time Liveness & Face Detection Loop (Blocks Phone Photos + Auto-Enables Button)
  useEffect(() => {
    if (!cameraActive || !modelsLoaded) return;

    let cancelled = false;
    livenessTrackerRef.current = {
      minEar: 1.0,
      maxEar: 0.0,
      nosePositions: [],
      blinkDetected: false,
      motionDetected: false,
    };
    setLiveFaceReady(false);
    setLiveDescriptorBuffer(null);
    setLivenessStatus('Scanning live face... Please blink naturally once.');

    const interval = setInterval(async () => {
      if (cancelled || !videoRef.current || videoRef.current.readyState !== 4) return;

      try {
        const detection = await faceapi
          .detectSingleFace(
            videoRef.current,
            new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })
          )
          .withFaceLandmarks()
          .withFaceDescriptor();

        if (!detection) {
          setLiveFaceReady(false);
          setLivenessStatus('No face in frame. Look towards the camera (glasses & natural angles supported).');
          return;
        }

        const landmarks = detection.landmarks;
        const leftEye = landmarks.getLeftEye();
        const rightEye = landmarks.getRightEye();
        const nose = landmarks.getNose()[3];

        const ear = (getEyeAspectRatio(leftEye) + getEyeAspectRatio(rightEye)) / 2.0;
        const tracker = livenessTrackerRef.current;

        if (ear < tracker.minEar) tracker.minEar = ear;
        if (ear > tracker.maxEar) tracker.maxEar = ear;

        // Eye blink delta check (distinguishes real 3D human eyes from static screen photos)
        if (tracker.maxEar - tracker.minEar >= 0.045) {
          tracker.blinkDetected = true;
        }

        // Natural 3D micro-head movement check
        tracker.nosePositions.push({ x: nose.x, y: nose.y });
        if (tracker.nosePositions.length > 20) tracker.nosePositions.shift();
        if (tracker.nosePositions.length >= 4) {
          const xs = tracker.nosePositions.map((p) => p.x);
          const ys = tracker.nosePositions.map((p) => p.y);
          const span = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
          if (span >= 4.5 && span <= 140) {
            tracker.motionDetected = true;
          }
        }

        const descriptorArr = Array.from(detection.descriptor);
        setLiveDescriptorBuffer(descriptorArr);

        if (tracker.blinkDetected || tracker.motionDetected) {
          setLiveFaceReady(true);
          setLivenessStatus('Live human face verified & locked! Option auto-enabled.');
        } else {
          setLiveFaceReady(false);
          setLivenessStatus('Face detected — blink once or move head slightly to prove live presence...');
        }
      } catch {
        // Ignore transient frame read errors
      }
    }, 350);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [cameraActive, modelsLoaded]);

  // 3. Fetch Departments, Created Classes & HOD Teachers after Login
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
        const tData = await responses[2].json();
        if (Array.isArray(tData)) setHodTeachers(tData);
      }
    } catch (err) {
      console.error('Error loading classes:', err);
    }
  };

  // 4. Fetch Selected Class Overview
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

  // ==================== WEBCAM & MULTI-ANGLE FACE CAPTURE ====================

  const startWebcam = async () => {
    setFeedback(null);
    setLiveFaceReady(false);
    setLiveDescriptorBuffer(null);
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
    setLiveFaceReady(false);
    setLiveDescriptorBuffer(null);
  };

  const captureMultiAngleFace = async () => {
    if (!modelsLoaded) throw new Error('Face AI models still loading. Wait 3 seconds.');
    if (!videoRef.current || !cameraActive) throw new Error('Turn on the camera first.');
    if (!liveFaceReady) {
      throw new Error('Liveness not verified yet. Blink naturally in front of the live camera.');
    }

    // Capture 3 rapid samples so slight head tilts and glasses match effortlessly
    const samples = [];
    for (let i = 0; i < 3; i++) {
      const det = await faceapi
        .detectSingleFace(
          videoRef.current,
          new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 })
        )
        .withFaceLandmarks()
        .withFaceDescriptor();
      if (det) {
        samples.push(Array.from(det.descriptor));
      }
      await new Promise((r) => setTimeout(r, 180));
    }

    if (samples.length === 0) {
      throw new Error('No live face detected! Look towards the camera.');
    }
    return samples;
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
    setAdminActiveSection('student');
    setAdminCapturedFace(null);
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
        setAdminMsg({
          type: 'success',
          text: `Class ${newClassDept} • Year ${newClassYear} • Sec ${newClassSec} created successfully!`,
        });
        await fetchClassesAndDepts(authUser);
      }
    } catch {
      setAdminMsg({ type: 'error', text: 'Backend connection error.' });
    }
  };

  const handleCaptureStudentFaceInAdmin = async () => {
    setAdminMsg(null);
    setScanningFace(true);
    try {
      const samples = await captureMultiAngleFace();
      setAdminCapturedFace(samples);
      stopWebcam();
      setAdminMsg({
        type: 'success',
        text: 'Live student face captured & verified! Now click Confirm Student Enrollment.',
      });
    } catch (err) {
      setAdminMsg({ type: 'error', text: err.message });
    } finally {
      setScanningFace(false);
    }
  };

  const handleAdminAddStudent = async (e) => {
    e.preventDefault();
    setAdminMsg(null);
    const cls = classesList.find((c) => c.slug === targetClassSlug);
    if (!cls) {
      setAdminMsg({ type: 'error', text: 'Please select a class.' });
      return;
    }

    if (!adminCapturedFace) {
      setAdminMsg({
        type: 'error',
        text: 'Please capture and verify the student’s live face before enrolling.',
      });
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
        face_id: adminCapturedFace,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setAdminMsg({ type: 'error', text: data.detail });
    } else {
      setAdminMsg({
        type: 'success',
        text: `Student ${stuName} & Live Face ID registered in ${cls.dept} Yr ${cls.year} Sec ${cls.section} successfully!`,
      });
      setStuRegNo('');
      setStuName('');
      setStuPwd('');
      setAdminCapturedFace(null);
    }
  };

  const handleAdminAddTeacher = async (e) => {
    e.preventDefault();
    setAdminMsg(null);
    const cls = classesList.find((c) => c.slug === targetClassSlug);
    if (!cls) {
      setAdminMsg({ type: 'error', text: 'Please select a class.' });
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
      setAdminMsg({
        type: 'success',
        text: `Teacher ${tchName} assigned to ${cls.dept} Yr ${cls.year} Sec ${cls.section} successfully!`,
      });
      setTchId('');
      setTchName('');
      setTchPwd('');
    }
  };

  const handleAdminAddHOD = async (e) => {
    e.preventDefault();
    setAdminMsg(null);
    try {
      const res = await fetch(`${API_BASE}/admin/add-hod`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dept: hodDept,
          id: hodId,
          name: hodName,
          password: hodPwd,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAdminMsg({ type: 'error', text: data.detail || 'Could not assign HOD.' });
      } else {
        setAdminMsg({ type: 'success', text: data.message });
        setHodId('');
        setHodName('');
        setHodPwd('');
      }
    } catch {
      setAdminMsg({ type: 'error', text: 'Backend connection error.' });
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
    setAiResponse('Analyzing attendance records with Gemini AI...');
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
      const samples = await captureMultiAngleFace();
      const res = await fetch(`${API_BASE}/student/register-face`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reg_no: authUser.id,
          students_table: selectedClass.students_table,
          descriptor: samples,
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
      if (!liveFaceReady || !liveDescriptorBuffer) {
        throw new Error('Live face liveness check required. Blink naturally in front of the camera.');
      }

      const res = await fetch(`${API_BASE}/attendance/mark`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reg_no: authUser.id,
          dept: selectedClass.dept,
          year: selectedClass.year,
          section: selectedClass.section,
          otp: enteredOtp,
          face_descriptor: liveDescriptorBuffer,
          liveness_verified: true,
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

  // Compute Teacher Summary Counts (Privacy-safe: only numbers shown)
  const totalStudentsCount = overview?.students?.length || 0;
  const activePeriodCol = currentActiveSession
    ? `period_${currentActiveSession.period_number}`
    : overview?.sessions?.length
    ? `period_${overview.sessions[overview.sessions.length - 1].period_number}`
    : null;
  const presentStudentsCount = activePeriodCol
    ? (overview?.attendance || []).filter((r) => r[activePeriodCol] === 'P').length
    : 0;
  const absentStudentsCount = Math.max(0, totalStudentsCount - presentStudentsCount);

  // ==================== LOGIN VIEW ====================
  if (!authUser) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 font-sans flex flex-col justify-center px-4 py-8">
        <div className="max-w-md w-full mx-auto space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center justify-center bg-indigo-600 p-3 rounded-2xl shadow-lg shadow-indigo-600/30">
              <ShieldCheck className="w-8 h-8 text-white" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">SmartAttend AI — College Portal</h1>
            <p className="text-xs text-slate-400 font-medium">Please select your role to continue</p>
          </div>

          <div className="bg-slate-900 border border-slate-800 p-1.5 rounded-2xl grid grid-cols-4 gap-1 shadow-lg">
            <button
              type="button"
              onClick={() => handleSwitchTab('student')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                loginRoleTab === 'student'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5" /> Student
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('teacher')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                loginRoleTab === 'teacher'
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" /> Teacher
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('hod')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                loginRoleTab === 'hod'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
              }`}
            >
              <Award className="w-3.5 h-3.5" /> HOD
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('admin')}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                loginRoleTab === 'admin'
                  ? 'bg-amber-600 text-white shadow-md'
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
              <p className="text-xs text-slate-400 mb-4">Oversight & Institution Setup</p>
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
                onClick={() => {
                  fetchClassesAndDepts(authUser);
                  fetchClassOverview(selectedClass);
                }}
                title="Refresh Portal Data"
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
        {/* ================= 1. ADMIN PORTAL (FACE REGISTRATION AT ENROLLMENT) ================= */}
        {authUser.role === 'admin' && (
          <div className="space-y-6">
            {adminMsg && (
              <div
                className={`p-4 rounded-xl text-xs font-medium ${
                  adminMsg.type === 'success'
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                    : 'bg-rose-500/15 border border-rose-500/40 text-rose-300'
                }`}
              >
                {adminMsg.text}
              </div>
            )}

            <div className="bg-slate-900 border border-slate-800 p-2 rounded-2xl flex flex-wrap gap-1 shadow">
              <button
                onClick={() => {
                  stopWebcam();
                  setAdminActiveSection('student');
                }}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                  adminActiveSection === 'student'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <GraduationCap className="w-4 h-4" /> Add Student
              </button>
              <button
                onClick={() => {
                  stopWebcam();
                  setAdminActiveSection('teacher');
                }}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                  adminActiveSection === 'teacher'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <UserCheck className="w-4 h-4" /> Add Teacher
              </button>
              <button
                onClick={() => {
                  stopWebcam();
                  setAdminActiveSection('hod');
                }}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                  adminActiveSection === 'hod'
                    ? 'bg-purple-600 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <Award className="w-4 h-4" /> Add HOD
              </button>
              <button
                onClick={() => {
                  stopWebcam();
                  setAdminActiveSection('class');
                }}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                  adminActiveSection === 'class'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                }`}
              >
                <PlusCircle className="w-4 h-4" /> Create Class
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2">
                {adminActiveSection === 'student' && (
                  <form onSubmit={handleAdminAddStudent} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-emerald-400 font-semibold text-sm">
                        <GraduationCap className="w-5 h-5" /> Enroll Student & Register Live Face ID
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {modelsLoaded ? 'Face AI Ready' : 'Loading Face AI...'}
                      </span>
                    </div>

                    <div className="space-y-3">
                      <label className="block text-xs text-slate-400">Select Target Class</label>
                      <div className="relative">
                        <select
                          required
                          value={targetClassSlug}
                          onChange={(e) => setTargetClassSlug(e.target.value)}
                          className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs font-medium text-white focus:outline-none focus:border-emerald-500 cursor-pointer"
                        >
                          <option value="">-- Choose Class --</option>
                          {classesList.map((c) => (
                            <option key={c.slug} value={c.slug}>
                              {c.dept} — Year {c.year} — Section {c.section}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Register Number</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. 720825108023"
                            value={stuRegNo}
                            onChange={(e) => setStuRegNo(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs font-mono focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Student Full Name</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Adarsh S"
                            value={stuName}
                            onChange={(e) => setStuName(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Portal Access Password</label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                          <input
                            type="password"
                            required
                            placeholder="Set student password"
                            value={stuPwd}
                            onChange={(e) => setStuPwd(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-xs focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                      </div>

                      {/* Live Biometric Capture at Student Registration */}
                      <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-300 flex items-center gap-1.5">
                            <ScanFace className="w-4 h-4 text-emerald-400" />
                            Student Live Face Registration (Required)
                          </span>
                          {!cameraActive ? (
                            <button
                              type="button"
                              onClick={startWebcam}
                              className="text-emerald-400 hover:text-emerald-300 flex items-center gap-1 font-semibold cursor-pointer"
                            >
                              <Camera className="w-3.5 h-3.5" /> Open Camera
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={stopWebcam}
                              className="text-rose-400 font-semibold cursor-pointer"
                            >
                              Close Camera
                            </button>
                          )}
                        </div>

                        {adminCapturedFace ? (
                          <div className="flex items-center justify-between bg-emerald-500/15 border border-emerald-500/40 rounded-lg px-3 py-2 text-xs text-emerald-300">
                            <span className="flex items-center gap-1.5 font-medium">
                              <CheckCircle2 className="w-4 h-4" /> Multi-angle Face ID captured & verified
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setAdminCapturedFace(null);
                                startWebcam();
                              }}
                              className="underline text-[11px] cursor-pointer"
                            >
                              Retake
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden aspect-video max-h-52 mx-auto flex items-center justify-center">
                              <video
                                ref={videoRef}
                                autoPlay
                                muted
                                playsInline
                                className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
                              />
                              {!cameraActive && (
                                <p className="text-xs text-slate-500 text-center px-4">
                                  Open camera to capture student’s live face (glasses & natural head angles supported)
                                </p>
                              )}
                            </div>

                            {cameraActive && (
                              <div className="space-y-2">
                                <p
                                  className={`text-[11px] text-center font-medium ${
                                    liveFaceReady ? 'text-emerald-400' : 'text-amber-400'
                                  }`}
                                >
                                  {livenessStatus}
                                </p>
                                <button
                                  type="button"
                                  onClick={handleCaptureStudentFaceInAdmin}
                                  disabled={scanningFace || !liveFaceReady}
                                  className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold py-2 rounded-lg text-xs cursor-pointer transition"
                                >
                                  {scanningFace
                                    ? 'Capturing Multi-Angle Face...'
                                    : liveFaceReady
                                    ? 'Capture & Lock Student Face ID'
                                    : 'Blink Naturally to Enable Capture'}
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={!adminCapturedFace}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold py-3 rounded-xl text-xs cursor-pointer shadow-md transition"
                    >
                      Confirm Student Enrollment
                    </button>
                  </form>
                )}

                {adminActiveSection === 'teacher' && (
                  <form onSubmit={handleAdminAddTeacher} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                    <div className="flex items-center gap-2 text-indigo-400 font-semibold text-sm">
                      <UserCheck className="w-5 h-5" /> Assign Class Teacher
                    </div>

                    <div className="space-y-3">
                      <label className="block text-xs text-slate-400">Select Target Class</label>
                      <div className="relative">
                        <select
                          required
                          value={targetClassSlug}
                          onChange={(e) => setTargetClassSlug(e.target.value)}
                          className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs font-medium text-white focus:outline-none focus:border-indigo-500 cursor-pointer"
                        >
                          <option value="">-- Choose Class --</option>
                          {classesList.map((c) => (
                            <option key={c.slug} value={c.slug}>
                              {c.dept} — Year {c.year} — Section {c.section}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Teacher Employee ID</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. FAC002"
                            value={tchId}
                            onChange={(e) => setTchId(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs font-mono focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Teacher Full Name</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Dr. Rajesh"
                            value={tchName}
                            onChange={(e) => setTchName(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Faculty Access Password</label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                          <input
                            type="password"
                            required
                            placeholder="Set teacher password"
                            value={tchPwd}
                            onChange={(e) => setTchPwd(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-xs focus:outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="w-full bg-indigo-600 hover:bg-indigo-500 text-white font-semibold py-3 rounded-xl text-xs cursor-pointer shadow-md transition"
                    >
                      Confirm Teacher Assignment
                    </button>
                  </form>
                )}

                {adminActiveSection === 'hod' && (
                  <form onSubmit={handleAdminAddHOD} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                    <div className="flex items-center gap-2 text-purple-400 font-semibold text-sm">
                      <Award className="w-5 h-5" /> Enroll Head of Department (HOD)
                    </div>
                    <p className="text-xs text-slate-400">Only one HOD can be assigned per academic department.</p>

                    <div className="space-y-3">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">HOD Department</label>
                          <div className="relative">
                            <select
                              value={hodDept}
                              onChange={(e) => setHodDept(e.target.value)}
                              className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer"
                            >
                              {(departments.length ? departments : [{ dept: 'AI&DS' }, { dept: 'CSE' }, { dept: 'IT' }, { dept: 'ECE' }]).map((d) => (
                                <option key={d.dept} value={d.dept}>{d.dept}</option>
                              ))}
                            </select>
                            <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1">HOD Employee ID</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. HOD001"
                            value={hodId}
                            onChange={(e) => setHodId(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs font-mono focus:outline-none focus:border-purple-500"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-slate-400 mb-1">HOD Full Name</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Dr. Haripriya"
                            value={hodName}
                            onChange={(e) => setHodName(e.target.value)}
                            className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs focus:outline-none focus:border-purple-500"
                          />
                        </div>

                        <div>
                          <label className="block text-xs text-slate-400 mb-1">Administrative Access Password</label>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3.5" />
                            <input
                              type="password"
                              required
                              placeholder="Set HOD password"
                              value={hodPwd}
                              onChange={(e) => setHodPwd(e.target.value)}
                              className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-xs focus:outline-none focus:border-purple-500"
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="w-full bg-purple-600 hover:bg-purple-500 text-white font-semibold py-3 rounded-xl text-xs cursor-pointer shadow-md transition"
                    >
                      Authorize Department HOD
                    </button>
                  </form>
                )}

                {adminActiveSection === 'class' && (
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
                    <div className="flex items-center gap-2 text-amber-500 font-semibold text-sm">
                      <PlusCircle className="w-5 h-5" /> Create Class
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Academic Department</label>
                        <div className="relative">
                          <select
                            value={newClassDept}
                            onChange={(e) => setNewClassDept(e.target.value)}
                            className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white cursor-pointer"
                          >
                            {(departments.length ? departments : [{ dept: 'AI&DS' }, { dept: 'CSE' }, { dept: 'IT' }, { dept: 'ECE' }]).map((d) => (
                              <option key={d.dept} value={d.dept}>{d.dept}</option>
                            ))}
                          </select>
                          <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Year of Study</label>
                        <div className="relative">
                          <select
                            value={newClassYear}
                            onChange={(e) => setNewClassYear(Number(e.target.value))}
                            className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white cursor-pointer"
                          >
                            <option value={1}>Year 1</option>
                            <option value={2}>Year 2</option>
                            <option value={3}>Year 3</option>
                            <option value={4}>Year 4</option>
                          </select>
                          <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1">Class Section</label>
                        <div className="relative">
                          <select
                            value={newClassSec}
                            onChange={(e) => setNewClassSec(e.target.value)}
                            className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-xs text-white cursor-pointer"
                          >
                            <option value="A">Section A</option>
                            <option value="B">Section B</option>
                            <option value="C">Section C</option>
                            <option value="D">Section D</option>
                          </select>
                          <ChevronDown className="w-4 h-4 text-slate-400 absolute right-3.5 top-3 pointer-events-none" />
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={handleAdminCreateClass}
                      className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold py-3 rounded-xl text-xs flex items-center justify-center gap-1.5 cursor-pointer shadow transition"
                    >
                      <PlusCircle className="w-4.5 h-4.5" /> Confirm Class Creation
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 h-fit">
                <div className="flex items-center gap-2 text-slate-200 font-semibold text-sm border-b border-slate-800 pb-2">
                  <Layers className="w-4.5 h-4.5 text-amber-500" /> Current Campus Classes ({classesList.length})
                </div>

                <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                  {classesList.length === 0 ? (
                    <p className="text-[11px] text-slate-500 text-center py-6">No campus classes configured yet.</p>
                  ) : (
                    classesList.map((c) => (
                      <div key={c.slug} className="bg-slate-950 border border-slate-800/80 rounded-xl p-3 flex items-center justify-between hover:border-amber-500/40 transition">
                        <div>
                          <div className="font-semibold text-xs text-slate-200">
                            {c.dept} • Year {c.year}
                          </div>
                          <div className="text-[11px] font-medium text-slate-400 mt-0.5">
                            Section {c.section}
                          </div>
                        </div>
                        <span className="bg-slate-800 px-2.5 py-1 rounded-lg text-[10px] text-amber-400 font-bold uppercase">
                          Active
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= 2. TEACHER DASHBOARD (SUMMARY COUNTS ONLY - NO STUDENT DETAILS) ================= */}
        {authUser.role === 'teacher' && (
          <div className="space-y-6">
            {!selectedClass ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-400">
                No classes created yet. Ask the Staff Admin to create a class first.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left Column: Start Class + OTP + Gemini AI */}
                <div className="space-y-6">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 border-b border-slate-800/65 pb-2">
                      Active Class: {selectedClass.dept} • Year {selectedClass.year} • Sec {selectedClass.section}
                    </h2>

                    <div>
                      <label className="block text-xs text-slate-400 mb-1">Period Number (1 to 7)</label>
                      <select
                        value={periodNumber}
                        onChange={(e) => setPeriodNumber(Number(e.target.value))}
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm focus:outline-none"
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
                        className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleStartSession}
                      disabled={loading}
                      className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold py-2.5 rounded-xl flex items-center justify-center gap-2 text-sm cursor-pointer shadow"
                    >
                      <Play className="w-4 h-4" />
                      {loading ? 'Generating OTP...' : `Start Class (Period ${periodNumber}) & Generate OTP`}
                    </button>

                    {sessionError && (
                      <div className="bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs p-2.5 rounded-xl text-center">
                        {sessionError}
                      </div>
                    )}

                    {currentActiveSession && (
                      <div className="space-y-3 pt-1">
                        <div className="bg-indigo-950/70 border border-indigo-500/50 rounded-xl p-4 text-center shadow-inner">
                          <p className="text-[11px] uppercase tracking-wider text-indigo-300 font-bold">
                            Period {currentActiveSession.period_number} Active Class OTP
                          </p>
                          <div className="text-4xl font-mono font-extrabold tracking-widest text-white my-1.5 select-all">
                            {currentActiveSession.otp}
                          </div>
                          <p className="text-xs text-slate-300">
                            {currentActiveSession.session_name}
                          </p>
                          <p className="text-xs text-emerald-400 mt-1 font-semibold">
                            Present: {currentActiveSession.present} / {currentActiveSession.total_students}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={handleEndSession}
                          disabled={loading}
                          className="w-full bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 font-medium py-2 rounded-xl flex items-center justify-center gap-2 text-xs cursor-pointer transition"
                        >
                          <Square className="w-4 h-4" /> End Period (Mark Remaining Absent)
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Gemini AI Assistant */}
                  <div className="bg-slate-900 border border-indigo-500/30 rounded-2xl p-5 space-y-3">
                    <div className="flex items-center gap-2 font-semibold text-sm">
                      <Sparkles className="w-4 h-4 text-indigo-400" /> Gemini AI Assistant
                    </div>
                    <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-xs text-slate-300 whitespace-pre-line min-h-[110px] max-h-60 overflow-y-auto">
                      {aiResponse}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={aiPrompt}
                        onChange={(e) => setAiPrompt(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAskAI()}
                        placeholder="Ask about today's attendance..."
                        className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-xs focus:outline-none"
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

                {/* Right 2 Columns: Summary Metrics + Sessions Table (No Student Roster Exposed) */}
                <div className="lg:col-span-2 space-y-6">
                  {/* Privacy-Safe Summary Cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                      <p className="text-xs text-slate-400 font-medium">Total Students</p>
                      <p className="text-3xl font-extrabold text-white mt-1">{totalStudentsCount}</p>
                    </div>
                    <div className="bg-slate-900 border border-emerald-500/30 rounded-2xl p-5">
                      <p className="text-xs text-emerald-400 font-medium">Present Students</p>
                      <p className="text-3xl font-extrabold text-emerald-400 mt-1">{presentStudentsCount}</p>
                    </div>
                    <div className="bg-slate-900 border border-rose-500/30 rounded-2xl p-5">
                      <p className="text-xs text-rose-400 font-medium">Absent Students</p>
                      <p className="text-3xl font-extrabold text-rose-400 mt-1">{absentStudentsCount}</p>
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                    <div className="flex items-center justify-between mb-3 border-b border-slate-800 pb-2">
                      <h2 className="font-semibold text-sm flex items-center gap-2">
                        <Clock className="w-4 h-4 text-indigo-400" /> Sessions Conducted
                      </h2>
                      <span className="text-xs text-slate-400 font-mono">Date: {overview?.date}</span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 px-2">Sess #</th>
                            <th className="py-2 px-2">Period</th>
                            <th className="py-2 px-2">Session Name</th>
                            <th className="py-2 px-2">Teacher</th>
                            <th className="py-2 px-2 text-center">Total</th>
                            <th className="py-2 px-2 text-center">Present</th>
                            <th className="py-2 px-2 text-center">Absent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {(overview?.sessions || []).map((s) => (
                            <tr key={s.session_number}>
                              <td className="py-2 px-2 font-mono">{s.session_number}</td>
                              <td className="py-2 px-2 font-semibold text-indigo-300">P{s.period_number}</td>
                              <td className="py-2 px-2 font-medium">{s.session_name}</td>
                              <td className="py-2 px-2 text-slate-400">{s.teacher}</td>
                              <td className="py-2 px-2 text-center">{s.total_students}</td>
                              <td className="py-2 px-2 text-center text-emerald-400 font-bold">{s.present}</td>
                              <td className="py-2 px-2 text-center text-rose-400 font-bold">{s.absent}</td>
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
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                              active
                                ? 'bg-indigo-600 text-white shadow-sm'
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

        {/* ================= 3. HOD PORTAL ================= */}
        {authUser.role === 'hod' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setHodTab('classes')}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition cursor-pointer ${
                    hodTab === 'classes'
                      ? 'bg-purple-600 text-white shadow-md'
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
                      ? 'bg-purple-600 text-white shadow-md'
                      : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <UserCheck className="w-4 h-4" /> Department Teachers ({hodTeachers.length})
                </button>
              </div>

              {hodTab === 'classes' && (
                <div className="flex items-center gap-2 min-w-[260px]">
                  <label className="text-xs text-slate-400 font-medium whitespace-nowrap">Target Class:</label>
                  <div className="relative flex-1">
                    <select
                      value={selectedClass?.slug || ''}
                      onChange={(e) => {
                        const found = classesList.find((c) => c.slug === e.target.value);
                        if (found) setSelectedClass(found);
                      }}
                      className="w-full appearance-none bg-slate-800 border border-slate-700 rounded-xl pl-3.5 pr-9 py-2 text-xs font-semibold text-white focus:outline-none focus:border-purple-500 cursor-pointer"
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
                  No classes found for department <strong>{authUser.dept}</strong>.
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                      <p className="text-xs text-slate-400">Class Label</p>
                      <p className="text-lg font-bold text-purple-400 mt-0.5">
                        {selectedClass.dept} • Year {selectedClass.year} • Sec {selectedClass.section}
                      </p>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                      <p className="text-xs text-slate-400">Registered Students</p>
                      <p className="text-lg font-bold text-white mt-0.5">
                        {overview?.students?.length || 0} Students
                      </p>
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
                      <p className="text-xs text-slate-400">Sessions Conducted ({overview?.date})</p>
                      <p className="text-lg font-bold text-emerald-400 mt-0.5">
                        {overview?.sessions?.length || 0} Periods Completed
                      </p>
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                    <h2 className="font-semibold text-sm mb-3 flex items-center gap-2 border-b border-slate-800 pb-2">
                      <Clock className="w-4 h-4 text-purple-400" /> Class Session Log
                    </h2>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            <th className="py-2 px-2">Session #</th>
                            <th className="py-2 px-2">Period</th>
                            <th className="py-2 px-2">Subject / Session Name</th>
                            <th className="py-2 px-2">Teacher</th>
                            <th className="py-2 px-2 text-center">Total</th>
                            <th className="py-2 px-2 text-center">Present</th>
                            <th className="py-2 px-2 text-center">Absent</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {(overview?.sessions || []).map((s) => (
                            <tr key={s.session_number}>
                              <td className="py-2 px-2 font-mono">{s.session_number}</td>
                              <td className="py-2 px-2 font-semibold text-purple-300">P{s.period_number}</td>
                              <td className="py-2 px-2 font-medium">{s.session_name}</td>
                              <td className="py-2 px-2 text-slate-400">{s.teacher}</td>
                              <td className="py-2 px-2 text-center">{s.total_students}</td>
                              <td className="py-2 px-2 text-center text-emerald-400 font-bold">{s.present}</td>
                              <td className="py-2 px-2 text-center text-rose-400 font-bold">{s.absent}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                    <h2 className="font-semibold text-sm mb-3 flex items-center gap-2 border-b border-slate-800 pb-2">
                      <Users className="w-4 h-4 text-emerald-400" /> Class 7-Period Attendance Matrix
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
                            <th className="py-2 px-2 text-center font-semibold text-slate-300">Total</th>
                            <th className="py-2 px-2 text-center font-semibold text-emerald-400">Present</th>
                            <th className="py-2 px-2 text-center font-semibold text-rose-400">Absent</th>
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
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
                <div className="flex items-center justify-between mb-4 border-b border-slate-800 pb-3">
                  <h2 className="font-semibold text-base flex items-center gap-2">
                    <UserCheck className="w-5 h-5 text-purple-400" /> Authorized Faculty Directory — {authUser.dept}
                  </h2>
                  <span className="text-xs bg-slate-800 border border-slate-700 px-3 py-1 rounded-full text-slate-300 font-semibold">
                    Staff Force: {hodTeachers.length}
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 uppercase">
                        <th className="py-3 px-3">Teacher ID</th>
                        <th className="py-3 px-3">Teacher Name</th>
                        <th className="py-3 px-3">Department</th>
                        <th className="py-3 px-3">Teaching Responsibilities</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70 text-sm">
                      {hodTeachers.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-800/40">
                          <td className="py-3 px-3 font-mono text-xs text-purple-300 font-medium">{t.id}</td>
                          <td className="py-3 px-3 font-semibold">{t.teacher_name}</td>
                          <td className="py-3 px-3 text-xs text-slate-400 font-medium">{t.dept}</td>
                          <td className="py-3 px-3 text-xs">
                            <div className="flex flex-wrap gap-1.5">
                              {(t.assigned_classes || []).map((clsLabel, idx) => (
                                <span
                                  key={idx}
                                  className="bg-slate-800 border border-slate-700 px-2.5 py-0.5 rounded-full text-slate-200 font-semibold"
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

        {/* ================= 4. STUDENT PORTAL (LIVENESS + AUTO-ENABLE) ================= */}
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
                <div className="text-right text-xs font-semibold">
                  <span className="text-emerald-400">
                    Sess: {studentTodayAttendance?.present ?? 0}/7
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
                <h2 className="font-semibold text-base">Verify & Mark Attendance</h2>
                <span className="text-xs text-emerald-400 font-semibold">
                  {modelsLoaded ? 'Face AI Active' : 'Loading models...'}
                </span>
              </div>

              <div className="flex items-center justify-between bg-slate-950 border border-slate-800 px-3.5 py-2.5 rounded-xl text-xs">
                <span className="text-slate-400 font-medium">1. Campus Access Wi-Fi Check</span>
                <span className={campusWifi ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                  {campusWifi ? 'PASS' : 'FAIL'}
                </span>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">2. Secure Period Code (OTP)</label>
                <div className="relative">
                  <KeyRound className="w-4.5 h-4.5 text-slate-500 absolute left-3.5 top-3.5" />
                  <input
                    type="text"
                    maxLength={6}
                    value={enteredOtp}
                    onChange={(e) => setEnteredOtp(e.target.value)}
                    placeholder="Enter 6-Digit OTP"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm font-mono tracking-widest focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    3. Live Biometric Scan ({isFaceRegistered ? 'Enrolled' : 'Not Enrolled'})
                  </span>
                  {!cameraActive ? (
                    <button
                      type="button"
                      onClick={startWebcam}
                      className="text-indigo-400 flex items-center gap-1 cursor-pointer font-semibold"
                    >
                      <Camera className="w-3.5 h-3.5" /> Open Camera
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopWebcam}
                      className="text-rose-400 cursor-pointer font-semibold"
                    >
                      Disable Camera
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
                      Open camera & blink naturally (anti-spoof protection active)
                    </div>
                  )}
                </div>

                {cameraActive && (
                  <p
                    className={`text-[11px] text-center font-semibold ${
                      liveFaceReady ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {livenessStatus}
                  </p>
                )}

                {!isFaceRegistered && (
                  <button
                    type="button"
                    onClick={handleRegisterFace}
                    disabled={scanningFace || !liveFaceReady}
                    className="w-full bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold py-2.5 rounded-xl text-xs cursor-pointer shadow-md"
                  >
                    {scanningFace ? 'Capturing Live Face...' : 'Register Live Face ID (Fallback)'}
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

              {/* Auto-enables automatically once live face liveness is verified */}
              <button
                type="submit"
                disabled={loading || !isFaceRegistered || !liveFaceReady || enteredOtp.length !== 6}
                className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold py-3 rounded-xl text-sm cursor-pointer transition shadow"
              >
                {scanningFace
                  ? 'Verifying Live Face...'
                  : loading
                  ? 'Marking attendance...'
                  : liveFaceReady
                  ? 'Live Face Verified — Mark Period Present'
                  : 'Waiting for Live Face & Blink...'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}