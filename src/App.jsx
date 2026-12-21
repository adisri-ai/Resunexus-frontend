import React, { useState, useEffect, useRef, useCallback } from "react";
import "./index.css";
import { Upload, Download, Search, ExternalLink, Layers, CheckCircle2, Loader2, FileText, BarChart3, RefreshCw, ChevronDown,
  ChevronUp, Pause, Play, MoreVertical, ArrowLeftRight } from "lucide-react";

import { motion, AnimatePresence } from "motion/react";

import { uploadJD, uploadCV, getStatus, getResults, downloadResults, saveCriterion, removeCriterion, pauseScan, resumeScan } from "./api.js";
import CriteriaPanel from "./components/CriteriaPanel.jsx";
import PreviewPanel from "./components/PreviewPanel.jsx";
import ChatPanel from "./components/ChatPanel.jsx";
import ComparePanel from "./components/ComparePanel.jsx";
import { useAuth } from "./context/AuthContext.jsx";

import logo from "./resunexus-logo.png";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

const scoreColor = (score) => {
  if (score >= 7.5) return "bg-emerald-500";
  if (score >= 5) return "bg-amber-400";
  return "bg-rose-400";
};

const scoreBadge = (score) => {
  if (score >= 7.5)
    return "text-emerald-700 bg-emerald-50 border-emerald-200";

  if (score >= 5)
    return "text-amber-700 bg-amber-50 border-amber-200";

  return "text-rose-700 bg-rose-50 border-rose-200";
};

// Identity of a candidate row = content id from the server (file names can repeat).
const rowId = (r) => r.cv_id || r.cv_name;

const DEFAULT_WEIGHT = 50;

const equalWeights = (n) => Array(n).fill(DEFAULT_WEIGHT);

// Weighted average of per-criterion scores. With equal weights this is the plain mean.
const weightedTotal = (scores = [], weights = []) => {
  if (scores.length === 0) return 0;
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return 0;
  return scores.reduce((acc, s, i) => acc + s * (weights[i] ?? 0), 0) / sum;
};

export default function App() {
  const { logout , user } = useAuth();
  const [activeTab, setActiveTab] = useState("upload");
  const [selectedFile, setSelectedFile] = useState(null);
  const [message, setMessage] = useState("");
  const [results, setResults] = useState([]);
  const [skills, setSkills] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [processing, setProcessing] = useState(false);
  const [workflowStep, setWorkflowStep] = useState(1);
  const [expandedRow, setExpandedRow] = useState(null);
  const [sortConfig, setSortConfig] = useState({
    key: "total_score",
    dir: "desc",
  });
  const [totalCandidates, setTotalCandidates] = useState(0);
  const [processedCandidates, setProcessedCandidates] = useState(0);
  const [failedCandidates, setFailedCandidates] = useState(0);
  const [skippedCandidates, setSkippedCandidates] = useState(0);
  const [userPaused, setUserPaused] = useState(false);   // the user pressed "Pause scan"
  const [pauseBusy, setPauseBusy] = useState(false);
  const [jdName, setJdName] = useState("");
  const [previewTarget, setPreviewTarget] = useState(null); // { kind: 'cv' | 'jd', id, name }
  const [openMenuRow, setOpenMenuRow] = useState(null);
  const [compareBaseId, setCompareBaseId] = useState(null);
  const [chatEpoch, setChatEpoch] = useState(0);              // new JD -> fresh conversation
  const [criteriaInfo, setCriteriaInfo] = useState("");
  const [freshNames, setFreshNames] = useState(() => new Set());
  const [weights, setWeights] = useState([]);
  const [criteriaBusy, setCriteriaBusy] = useState("");
  const [criteriaError, setCriteriaError] = useState("");

  const pollingRef = useRef(null);
  const pollInFlightRef = useRef(false);
  const pollFailuresRef = useRef(0);
  const lastProcessedRef = useRef(-1);
  const knownNamesRef = useRef(new Set());
  const switchedToResultsRef = useRef(false);
  const topScrollRef = useRef(null);
  const bottomScrollRef = useRef(null);

  const loadResults = async () => {
    try {
      const data = await getResults();
      setResults(data.rows || []);
      setSkills(data.skills || []);
      setJdName(data.jdName || "");
      if ((data.rows || []).length > 0) {
        setActiveTab("results");
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setMessage(`Selected: ${file.name}`);
  };

  const handleUpload = async () => {
    if (!selectedFile) return;

    let batchStarted = false;

    try {
      setProcessing(true);

      if (workflowStep < 3) {
        const data = await uploadJD(selectedFile);

        setSkills(data.skills);
        setJdName(data.jdName || selectedFile.name);
        setPreviewTarget(null);
        setChatEpoch((n) => n + 1);
        setWorkflowStep(3);
        setMessage(
          data.cached
            ? "JD uploaded. Same JD as before: criteria loaded from cache."
            : "JD uploaded successfully."
        );
      } else {
        // Remember who is already on the leaderboard so only NEW candidates get highlighted.
        knownNamesRef.current = new Set(results.map(rowId));
        switchedToResultsRef.current = false;
        pollFailuresRef.current = 0;
        lastProcessedRef.current = -1;
        // The server now grades resumes in the background and returns immediately.
        const data = await uploadCV(selectedFile);

        setProcessedCandidates(0);
        setFailedCandidates(0);
        setSkippedCandidates(0);
        setTotalCandidates(data.total || 0);

        if (!data.total) {
          setMessage(data.message || "No new resumes to process.");
        } else {
          batchStarted = true;
          setMessage(`Grading ${data.total} resume${data.total === 1 ? "" : "s"}…`);
          startPolling(); // leaderboard now updates live as each result arrives
        }
      }
    } catch (err) {
      console.error(err);
      setMessage(err.message && err.message.length < 200 ? err.message : "Upload failed.");
    } finally {
      // while a batch is running, `processing` is switched off by the poller when it finishes
      if (!batchStarted) setProcessing(false);
      setSelectedFile(null);
    }
  };

  // Fetch status + leaderboard once and merge it into the UI.
  const pollOnce = useCallback(async () => {
    if (pollInFlightRef.current) return;
    pollInFlightRef.current = true;

    try {
      const status = await getStatus();
      pollFailuresRef.current = 0;

      const shouldFetchResults =
        status.processed !== lastProcessedRef.current || !status.processing;

      if (shouldFetchResults) {
        lastProcessedRef.current = status.processed;
        const data = await getResults();
        const rows = data.rows || [];

        // highlight candidates that just arrived
        const arrived = rows
          .map(rowId)
          .filter((name) => !knownNamesRef.current.has(name));

        if (arrived.length > 0) {
          arrived.forEach((name) => knownNamesRef.current.add(name));
          setFreshNames((prev) => new Set([...prev, ...arrived]));
          setTimeout(() => {
            setFreshNames((prev) => {
              const next = new Set(prev);
              arrived.forEach((name) => next.delete(name));
              return next;
            });
          }, 3500);
        }

        setResults(rows);
        setSkills(data.skills || []);
        setJdName(data.jdName || "");

        // show the leaderboard as soon as the first candidate is graded
        if (rows.length > 0 && !switchedToResultsRef.current) {
          switchedToResultsRef.current = true;
          setActiveTab("results");
        }
      }

      setProcessedCandidates(status.processed);
      setTotalCandidates(status.total);
      setFailedCandidates(status.failed || 0);
      setSkippedCandidates(status.skipped || 0);
      setUserPaused(Boolean(status.processing && status.user_paused));

      if (status.processing && status.user_paused) {
        setMessage("Scan paused. Nothing is sent to the AI until you resume.");
      } else if (status.processing && status.paused) {
        // the AI service itself is waiting (e.g. its daily limit); the queue resumes by itself
        setMessage(
          (status.error || "The AI service is busy.") +
            " Your resumes are safely queued and will continue automatically."
        );
      }

      if (!status.processing) {
        clearInterval(pollingRef.current);
        setProcessing(false);
        setWorkflowStep(5);
        setActiveTab("results");

        const notes = [];
        if (status.failed > 0) notes.push(`${status.failed} could not be read`);
        if (status.skipped > 0)
          notes.push(`${status.skipped} duplicate${status.skipped === 1 ? "" : "s"} skipped`);

        if (status.error) {
          setMessage(status.error);
        } else if (notes.length > 0) {
          setMessage(`Done. ${status.processed} graded, ${notes.join(", ")}.`);
        } else {
          setMessage("Processing Complete!");
        }
      }
    } catch (err) {
      console.error(err);
      // tolerate a few hiccups (e.g. a cold-starting server) before giving up
      pollFailuresRef.current += 1;
      if (pollFailuresRef.current >= 5) {
        clearInterval(pollingRef.current);
        setProcessing(false);
        setMessage("Lost connection to the server. Use refresh to check progress.");
      }
    } finally {
      pollInFlightRef.current = false;
    }
  }, []);

  const startPolling = useCallback(() => {
    clearInterval(pollingRef.current);
    pollOnce();
    pollingRef.current = setInterval(pollOnce, 4000);
  }, [pollOnce]);

  useEffect(() => {
    loadResults();
    // If the page is reloaded while resumes are being graded, pick the live view back up.
    (async () => {
      try {
        const status = await getStatus();
        if (status.processing) {
          setProcessing(true);
          setProcessedCandidates(status.processed);
          setTotalCandidates(status.total);
          setFailedCandidates(status.failed || 0);
          setUserPaused(Boolean(status.user_paused));
          setActiveTab("results");
          startPolling();
        }
      } catch (err) {
        console.error(err);
      }
    })();
    return () => {
      clearInterval(pollingRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!openMenuRow) return;
    const closeMenu = () => setOpenMenuRow(null);
    window.addEventListener("click", closeMenu);
    return () => window.removeEventListener("click", closeMenu);
  }, [openMenuRow]);

  const handleDownload = async () => {
    try {
      await downloadResults(activeWeights);
    } catch (err) {
      console.error(err);
    }
  };

  // Pause / resume the scan. The resume being graded at this moment still finishes.
  const handleTogglePause = async () => {
    if (pauseBusy) return;
    setPauseBusy(true);
    try {
      if (userPaused) {
        await resumeScan();
        setUserPaused(false);
        setMessage("Scan resumed.");
      } else {
        await pauseScan();
        setUserPaused(true);
        setMessage(
          "Scan paused. The resume being graded right now will finish; nothing more is sent to the AI until you resume."
        );
      }
    } catch (err) {
      setMessage(err.message || "Could not change the scan state.");
    } finally {
      setPauseBusy(false);
    }
  };

  const handleRefresh = async () => {
    try {
      const status = await getStatus();
      setProcessing(status.processing);
      setProcessedCandidates(status.processed);
      setTotalCandidates(status.total);
      setFailedCandidates(status.failed || 0);
      setUserPaused(Boolean(status.processing && status.user_paused));
      if (status.processing) startPolling();

      const data = await getResults();
      setResults(data.rows || []);
      setSkills(data.skills || []);
    } catch (err) {
      console.error(err);
    }
  };

  const handleSort = (key) => {
    setSortConfig((prev) =>
      prev.key === key
        ? {
            key,
            dir: prev.dir === "desc" ? "asc" : "desc",
          }
        : {
            key,
            dir: "desc",
          }
    );
  };

  // Weights stay in sync with the criteria list: if the length ever differs
  // (new JD, criterion added/removed elsewhere), fall back to equal weights.
  const activeWeights =
    weights.length === skills.length ? weights : equalWeights(skills.length);

  // total_score shown/sorted on the leaderboard is always the weighted total
  const rowsWithTotals = results.map((r) => ({
    ...r,
    total_score: weightedTotal(r.scores, activeWeights),
  }));

  const handleWeightChange = (index, value) => {
    setWeights(() => {
      const next = [...activeWeights];
      next[index] = value;
      return next;
    });
    setExpandedRow(null);
  };

  const handleResetWeights = () => setWeights(equalWeights(skills.length));

  // Add (index === null) or change (index = i) a criterion. LLM re-scores only that criterion.
  const handleSaveCriterion = async (text, index) => {
    const n = results.length;
    setCriteriaError("");
    setCriteriaInfo("");
    setCriteriaBusy(
      `Evaluating ${n} resume${n === 1 ? "" : "s"} for "${text}"… this can take a few minutes for large batches.`
    );
    try {
      const data = await saveCriterion(text, index);
      setSkills(data.skills || []);
      setResults(data.rows || []);
      if (data.reused > 0) {
        setCriteriaInfo(
          `Reused saved scores for ${data.reused} resume${data.reused === 1 ? "" : "s"}` +
            (data.evaluated > 0 ? `; evaluated ${data.evaluated} new.` : " (no AI calls needed).")
        );
      }
      if (index === null) {
        // number of criteria changed -> reset to equal weights
        setWeights(equalWeights((data.skills || []).length));
      }
      setExpandedRow(null);
      return true;
    } catch (err) {
      console.error(err);
      setCriteriaError(err.message || "Could not evaluate criterion.");
      return false;
    } finally {
      setCriteriaBusy("");
    }
  };

  // Remove a criterion. Pure score recomputation, no LLM call.
  const handleRemoveCriterion = async (index) => {
    setCriteriaError("");
    setCriteriaInfo("");
    const prevSkills = skills;
    const prevResults = results;
    const prevWeights = activeWeights;

    // Update instantly in the UI
    const nextSkills = skills.filter((_, i) => i !== index);
    setSkills(nextSkills);
    setResults(
      results.map((r) => ({
        ...r,
        scores: (r.scores || []).filter((_, i) => i !== index),
      }))
    );
    setWeights(equalWeights(nextSkills.length));
    setExpandedRow(null);
    if (sortConfig.key.startsWith("skill_")) {
      setSortConfig({ key: "total_score", dir: "desc" });
    }

    try {
      await removeCriterion(index); // keeps the server session / saved data in sync
    } catch (err) {
      console.error(err);
      setSkills(prevSkills);
      setResults(prevResults);
      setWeights(prevWeights);
      setCriteriaError(err.message || "Could not remove criterion.");
    }
  };

  const sortedResults = [...rowsWithTotals]
    .filter((r) =>
      r.cv_name?.toLowerCase().includes(searchQuery.toLowerCase())
    )
    .sort((a, b) => {
      const mul = sortConfig.dir === "desc" ? -1 : 1;

      if (sortConfig.key === "cv_name") {
        return (
          mul * (a.cv_name ?? "").localeCompare(b.cv_name ?? "")
        );
      }

      if (sortConfig.key === "total_score") {
        return (
          mul * ((a.total_score ?? 0) - (b.total_score ?? 0))
        );
      }

      const idx = Number(sortConfig.key.replace("skill_", ""));

      return (
        mul *
        ((a.scores?.[idx] ?? 0) - (b.scores?.[idx] ?? 0))
      );
    });

  const workflowSteps = [
    "Upload JD",
    "JD Processing",
    "Upload CV ZIP",
    "CV Processing",
    "Live Results",
  ];

  const SortIcon = ({ colKey }) => {
    if (sortConfig.key !== colKey)
      return (
        <ChevronDown
          size={12}
          className="opacity-30 ml-1 inline"
        />
      );

    return sortConfig.dir === "desc" ? (
      <ChevronDown
        size={12}
        className="ml-1 inline text-indigo-500"
      />
    ) : (
      <ChevronUp
        size={12}
        className="ml-1 inline text-indigo-500"
      />
    );
  };

  const handleTopScroll = (e) => {
    if (bottomScrollRef.current) {
      bottomScrollRef.current.scrollLeft =
        e.target.scrollLeft;
    }
  };

  const handleBottomScroll = (e) => {
    if (topScrollRef.current) {
      topScrollRef.current.scrollLeft =
        e.target.scrollLeft;
    }
  };

  return (
  <div className="flex bg-slate-50 min-h-screen font-sans">
    {/* SIDEBAR */}
    <aside className="w-72 bg-slate-900 text-white hidden lg:flex flex-col flex-shrink-0">
      <div className="px-8 py-8 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <img
            src={logo}
            alt="logo"
            className="w-12 h-12 rounded-xl object-cover"
          />

          <div>
            <h2 className="font-bold text-xl tracking-tight">
              ResuNexus
            </h2>

            <p className="text-slate-400 text-sm">
              Resume Intelligence
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 px-6 py-8">

        <p className="uppercase text-xs tracking-widest text-slate-500 mb-6">
          Workflow
        </p>

        <div className="space-y-5">

          {workflowSteps.map((step, index) => {
            const stepNumber = index+1;
            const active = workflowStep > index;
            const current = workflowStep === stepNumber;

            const clickable = stepNumber === 1 || stepNumber === 5 || stepNumber==3;


            return (

               <div
                  key={step}
                  onClick={() => {

                      if (!clickable) return;

                      if (stepNumber === 1) {
                          setWorkflowStep(1);

                          setActiveTab("upload");

                          setSelectedFile(null);

                          setMessage("");
                      }

                     if (stepNumber === 3) {

                          setWorkflowStep(3);

                          setActiveTab("upload");

                          setSelectedFile(null);

                          setMessage("");

                      }

                      if (stepNumber === 5) {

                          setActiveTab("results");

                      }

                  }}
                  className={`flex items-start gap-4 ${
                      clickable
                          ? "cursor-pointer hover:bg-slate-800 rounded-xl p-2 transition-colors"
                          : ""
                  }`}
              >

                <div
                  className={`w-9 h-9 rounded-full flex items-center justify-center border transition-all
                  ${
                    active
                      ? "bg-emerald-500 border-emerald-500"
                      : current
                      ? "bg-indigo-600 border-indigo-600"
                      : "bg-slate-800 border-slate-700"
                  }`}
                >

                  {active ? (
                    <CheckCircle2 size={16} />
                  ) : (
                    <span className="text-sm font-semibold">
                      {index + 1}
                    </span>
                  )}

                </div>

                <div>

                  <p
                    className={`font-medium ${
                      active || current
                        ? "text-white"
                        : "text-slate-400"
                    }`}
                  >
                    {step}
                  </p>

                  <p className="text-xs text-slate-500 mt-1">
                    {index === 0 &&
                      "Upload Job Description"}

                    {index === 1 &&
                      "Extract required skills"}

                    {index === 2 &&
                      "Upload resumes"}

                    {index === 3 &&
                      "AI evaluates candidates"}

                    {index === 4 &&
                      "View ranked results"}
                  </p>

                </div>

              </div>

            );

          })}

        </div>

        <div className="mt-12 rounded-xl bg-slate-800 p-5">

          <div className="flex items-center gap-2 mb-3">
            <BarChart3 size={18} />
            <span className="font-semibold">
              Session
            </span>
          </div>

          <div className="space-y-2 text-sm">

            <div className="flex justify-between">
              <span className="text-slate-400">
                Skills
              </span>

              <span>
                {skills.length}
              </span>
            </div>

            <div className="flex justify-between">
              <span className="text-slate-400">
                Results
              </span>

              <span>
                {results.length}
              </span>
            </div>

          </div>

        </div>

      </div>
    </aside>

    {/*MAIN SECTION*/}
    <main className="flex-1 flex flex-col min-w-0">
      {/* Header */}
      <header className="h-16 bg-white border-b border-slate-200 px-8 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-4">
          <img
            src={logo}
            alt="logo"
            className="w-9 h-9 rounded-xl object-cover"
          />
          <div>
            <h1 className="font-bold text-slate-800 leading-none">
              ResuNexus
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              JD-CV Intelligence Platform
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {processing && (
            <span className={`text-sm font-medium flex items-center gap-2 ${userPaused ? "text-amber-600" : "text-indigo-600"}`}>
              {userPaused ? <Pause size={14} /> : <Loader2 size={14} className="animate-spin" />}
              {userPaused ? "Paused" : "Processing..."}
            </span>
          )}

          {activeTab === "results" && (
            <>
              <button
                onClick={handleRefresh}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <RefreshCw size={16} />
              </button>

              {processing && (
                <button
                  onClick={handleTogglePause}
                  disabled={pauseBusy}
                  title={
                    userPaused
                      ? "Continue sending resumes to the AI"
                      : "Stop sending resumes to the AI for now (you can resume later)"
                  }
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium border transition-colors disabled:opacity-50 ${
                    userPaused
                      ? "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {pauseBusy ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : userPaused ? (
                    <Play size={14} />
                  ) : (
                    <Pause size={14} />
                  )}
                  {userPaused ? "Resume scan" : "Pause scan"}
                </button>
              )}

              {skills.length > 0 && (
                <button
                  onClick={() =>
                    setPreviewTarget({ kind: "jd", id: "jd", name: jdName || "Job description" })
                  }
                  className="flex items-center gap-2 px-4 py-2 bg-white text-slate-700 border border-slate-200 rounded-lg text-sm font-medium hover:bg-slate-50"
                >
                  <FileText size={14} />
                  View JD
                </button>
              )}

              <button
                onClick={handleDownload}
                className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-700"
              >
                <Download size={14} />
                Download XLSX
              </button>
               <button
                onClick={logout}
                className="flex items-center gap-2 px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-medium hover:bg-slate-700"
              >
                Logout
              </button>
            </>
          )}
        </div>
      </header>

      {/* Content */}
      <div className="flex-1 overflow-auto">
        <AnimatePresence mode="wait">
          {/* Upload Tab */}
          {activeTab === "upload" && (
            <motion.div
              key="upload"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="max-w-2xl mx-auto p-8"
            >
              <div className="mb-8">
                <h2 className="text-2xl font-bold text-slate-900">
                  Upload Documents
                </h2>
                <p className="text-slate-500 mt-1 text-sm">
                  Upload the Job Description PDF first, then upload the candidate ZIP.
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <label
                  htmlFor="fileUpload"
                  className="block border-2 border-dashed border-slate-200 rounded-xl m-4 p-12 flex flex-col items-center cursor-pointer hover:border-indigo-300 hover:bg-indigo-50/30 transition-all"
                >
                  <div className="w-16 h-16 rounded-2xl bg-indigo-50 flex items-center justify-center mb-4">
                    {selectedFile ? (
                      <FileText size={28} className="text-indigo-500" />
                    ) : (
                      <Upload size={28} className="text-indigo-400" />
                    )}
                  </div>

                  <p className="font-semibold text-slate-800">
                    {selectedFile
                      ? selectedFile.name
                      : "Click to browse files"}
                  </p>

                  <p className="text-slate-400 text-sm mt-1">
                    PDF (JD) or ZIP (CV batch)
                  </p>

                  <input
                    id="fileUpload"
                    type="file"
                    className="hidden"
                    accept=".pdf,.zip, .docx"
                    onChange={handleFileChange}
                  />
                </label>

                <div className="px-4 pb-4 flex justify-end">
                  <button
                    disabled={!selectedFile || processing}
                    onClick={handleUpload}
                    className="px-6 py-2.5 bg-slate-900 text-white rounded-xl text-sm font-semibold hover:bg-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                  >
                    {processing ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Processing...
                      </>
                    ) : (
                      <>
                        <Upload size={14} />
                        Upload & Process
                      </>
                    )}
                  </button>
                </div>
              </div>

              <AnimatePresence>
                {message && (
                  <motion.div
                    key="msg"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="mt-6 bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-xl px-5 py-4 text-sm font-medium"
                  >
                    {message}
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="mt-8 grid grid-cols-2 gap-4">
                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <FileText
                      size={18}
                      className="text-indigo-500"
                    />
                    <span className="font-semibold text-slate-800 text-sm">
                      Step 1 — Upload JD
                    </span>
                  </div>

                  <p className="text-xs text-slate-500 leading-relaxed">
                    Upload a Job Description PDF. The AI extracts the required skills
                    automatically.
                  </p>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
                  <div className="flex items-center gap-2 mb-2">
                    <BarChart3
                      size={18}
                      className="text-emerald-500"
                    />
                    <span className="font-semibold text-slate-800 text-sm">
                      Step 2 — Upload CV ZIP
                    </span>
                  </div>

                  <p className="text-xs text-slate-500 leading-relaxed">
                    Upload a ZIP containing resumes. Every resume is evaluated against
                    the uploaded JD.
                  </p>
                </div>
              </div>
            </motion.div>
          )}

          {/* Results Tab */}
          {activeTab === "results" && (
            <motion.div
              key="results"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="p-6 h-full flex flex-col"
            >
              <div className="flex items-center justify-between mb-5 flex-wrap gap-3">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">
                    Candidate Results
                  </h2>
                  <p className="text-sm text-slate-400 mt-0.5">
                    {totalCandidates > 0
                      ? `${processedCandidates}/${totalCandidates} candidates graded`
                      : `${results.length} candidates graded`}
                    {skippedCandidates > 0 && (
                      <span className="ml-2 text-slate-400">
                        · {skippedCandidates} duplicate{skippedCandidates === 1 ? "" : "s"} skipped
                      </span>
                    )}
                    {failedCandidates > 0 && (
                      <span className="ml-2 text-rose-500">
                        · {failedCandidates} could not be read
                      </span>
                    )}
                    {processing && (
                      <span className={`ml-2 font-medium ${userPaused ? "text-amber-600" : "text-indigo-500"}`}>
                        {userPaused ? "· paused" : "· live updating..."}
                      </span>
                    )}
                  </p>
                  {processing && totalCandidates > 0 && (
                    <div className="mt-2 h-1.5 w-64 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full transition-all duration-700 ${userPaused ? "bg-amber-400" : "bg-indigo-500"}`}
                        style={{
                          width: `${Math.min(
                            100,
                            ((processedCandidates + failedCandidates + skippedCandidates) / totalCandidates) * 100
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                </div>

                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={searchQuery}
                    placeholder="Search candidates..."
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300 w-56"
                  />
                </div>
              </div>

              {results.length > 0 && skills.length > 0 && (
                <CriteriaPanel
                  skills={skills}
                  weights={activeWeights}
                  resultCount={results.length}
                  busyLabel={criteriaBusy}
                  error={criteriaError}
                  info={criteriaInfo}
                  onSave={handleSaveCriterion}
                  onRemove={handleRemoveCriterion}
                  onWeightChange={handleWeightChange}
                  onResetWeights={handleResetWeights}
                />
              )}

              <div
                ref={topScrollRef}
                onScroll={handleTopScroll}
                className="overflow-x-auto overflow-y-hidden sticky top-0 z-20 bg-white border-b border-slate-200"
                style={{ height: "16px" }}
              >
                <div
                  style={{
                    width: `${1200 + skills.length * 130}px`,
                    height: "1px",
                  }}
                />
              </div>

              <div
                ref={bottomScrollRef}
                onScroll={handleBottomScroll}
                className="flex-1 overflow-auto rounded-xl border border-slate-200 shadow-sm bg-white"
              >
                {sortedResults.length > 0 &&  (
                  <div className="flex-1 flex flex-col gap-0">
                    <div
                      ref={topScrollRef}
                      onScroll={handleTopScroll}
                      className="overflow-x-auto overflow-y-hidden sticky top-0 z-20 bg-white border-b border-slate-200"
                      style={{ height: "16px" }}
                    >
                      <div style={{ width: `${1200 + skills.length * 130}px`, height: "1px" }} />
                    </div>
                     {/* Table container */}
                    <div
                      ref={bottomScrollRef}
                      onScroll={handleBottomScroll}
                      className="flex-1 overflow-auto rounded-xl border border-slate-200 shadow-sm bg-white"
                    >
                      <table className="w-full text-sm border-collapse">          
                                              <thead className="sticky top-0 z-10">
                                                <tr className="bg-slate-50 border-b border-slate-200">
                                                  <th className="text-left px-4 py-3 font-semibold text-slate-600 whitespace-nowrap sticky left-0 bg-slate-50 z-10 min-w-[200px]">
                                                    <button
                                                      onClick={() => handleSort("cv_name")}
                                                      className="flex items-center hover:text-slate-900"
                                                    >
                                                      Candidate <SortIcon colKey="cv_name" />
                                                    </button>
                                                  </th>
                      
                                                  {skills.map((skill, i) => (
                                                    <th
                                                      key={i}
                                                      className="px-3 py-3 font-semibold text-slate-600 whitespace-nowrap min-w-[130px] text-center"
                                                    >
                                                      <button
                                                        onClick={() => handleSort(`skill_${i}`)}
                                                        className="flex items-center justify-center w-full hover:text-slate-900 leading-snug"
                                                        title={skill}
                                                      >
                                                        <span className="max-w-[110px] truncate text-xs">{skill}</span>
                                                        <SortIcon colKey={`skill_${i}`} />
                                                      </button>
                                                    </th>
                                                  ))}
                      
                                                  <th className="px-4 py-3 font-semibold text-slate-600 whitespace-nowrap sticky right-0 bg-slate-50 z-10 text-center min-w-[110px]">
                                                    <button
                                                      onClick={() => handleSort("total_score")}
                                                      className="flex items-center justify-center w-full hover:text-slate-900"
                                                    >
                                                      Total <SortIcon colKey="total_score" />
                                                    </button>
                                                  </th>
                                                </tr>
                                              </thead>
                      
                                              <tbody>
                                                <AnimatePresence initial={false}>
                                                  {sortedResults.map((row, rowIdx) => {
                                                    const isExpanded = expandedRow === rowId(row);
                                                    return (
                                                      <React.Fragment key={rowId(row)}>
                                                        <motion.tr
                                                          initial={{ opacity: 0, y: 6 }}
                                                          animate={{ opacity: 1, y: 0 }}
                                                          transition={{ duration: 0.25 }}
                                                          onClick={() =>
                                                            setExpandedRow(isExpanded ? null : rowId(row))
                                                          }
                                                          className={`group border-b border-slate-100 cursor-pointer transition-colors duration-700 ${
                                                            isExpanded
                                                              ? "bg-indigo-50"
                                                              : freshNames.has(rowId(row))
                                                              ? "bg-emerald-50"
                                                              : "hover:bg-slate-50"
                                                          }`}
                                                        >
                                                          <td className="px-4 py-3 sticky left-0 bg-inherit z-10">
                                                            <div className="flex items-center justify-between gap-2">
                                                              <button
                                                                type="button"
                                                                onClick={(e) => {
                                                                  e.stopPropagation();
                                                                  setPreviewTarget({
                                                                    kind: "cv",
                                                                    id: rowId(row),
                                                                    name: row.cv_name,
                                                                  });
                                                                }}
                                                                className={`flex items-center gap-2 text-left hover:text-indigo-600 transition-colors min-w-0 ${
                                                                  previewTarget?.id === rowId(row) ? "text-indigo-600" : ""
                                                                }`}
                                                                title="Preview resume"
                                                              >
                                                                <div className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center flex-shrink-0">
                                                                  <FileText size={13} className="text-slate-500" />
                                                                </div>
                                                                <span
                                                                  className="font-medium text-slate-800 max-w-[160px] truncate underline-offset-2 hover:underline"
                                                                  title={row.cv_name}
                                                                >
                                                                  {row.cv_name}
                                                                </span>
                                                              </button>

                                                              <div
                                                                className={`relative flex-shrink-0 transition-opacity ${
                                                                  openMenuRow === rowId(row)
                                                                    ? "opacity-100"
                                                                    : "opacity-0 group-hover:opacity-100"
                                                                }`}
                                                                onClick={(e) => e.stopPropagation()}
                                                              >
                                                                <button
                                                                  type="button"
                                                                  onClick={() =>
                                                                    setOpenMenuRow((prev) =>
                                                                      prev === rowId(row) ? null : rowId(row)
                                                                    )
                                                                  }
                                                                  title="More actions"
                                                                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
                                                                >
                                                                  <MoreVertical size={15} />
                                                                </button>

                                                                {openMenuRow === rowId(row) && (
                                                                  <div className="absolute right-0 top-full mt-1 w-36 bg-white rounded-lg border border-slate-200 shadow-lg z-30 py-1">
                                                                    <button
                                                                      type="button"
                                                                      onClick={() => {
                                                                        setCompareBaseId(rowId(row));
                                                                        setOpenMenuRow(null);
                                                                      }}
                                                                      className="w-full px-3 py-2 text-left text-sm text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 flex items-center gap-2 transition-colors"
                                                                    >
                                                                      <ArrowLeftRight size={14} />
                                                                      Compare
                                                                    </button>
                                                                  </div>
                                                                )}
                                                              </div>
                                                            </div>
                                                          </td>
                      
                                                          {(row.scores || []).map((score, si) => (
                                                            <td key={si} className="px-3 py-3 text-center">
                                                              <div className="flex flex-col items-center gap-1">
                                                                <span className="font-semibold text-slate-700 text-xs">
                                                                  {typeof score === "number"
                                                                    ? score.toFixed(1)
                                                                    : "—"}
                                                                </span>
                                                                <div className="w-12 h-1 bg-slate-100 rounded-full overflow-hidden">
                                                                  <div
                                                                    className={`h-full rounded-full ${scoreColor(score)}`}
                                                                    style={{ width: `${(score / 10) * 100}%` }}
                                                                  />
                                                                </div>
                                                              </div>
                                                            </td>
                                                          ))}
                      
                                                          <td className="px-4 py-3 sticky right-0 bg-inherit z-10 text-center">
                                                            <span
                                                              className={`inline-block px-2.5 py-1 rounded-lg border text-xs font-bold ${scoreBadge(
                                                                row.total_score ?? 0
                                                              )}`}
                                                            >
                                                              {typeof row.total_score === "number"
                                                                ? row.total_score.toFixed(2)
                                                                : "—"}
                                                              <span className="font-normal opacity-60">/10</span>
                                                            </span>
                                                          </td>
                                                        </motion.tr>                                                                            
                                                        <AnimatePresence>
                                                          {isExpanded && (
                                                            <motion.tr
                                                              key={`exp-${rowIdx}`}
                                                              initial={{ opacity: 0 }}
                                                              animate={{ opacity: 1 }}
                                                              exit={{ opacity: 0 }}
                                                            >
                                                              <td
                                                                colSpan={skills.length + 2}
                                                                className="px-6 py-4 bg-indigo-50 border-b border-indigo-100"
                                                              >
                                                                <div className="flex flex-wrap gap-3">
                                                                  {skills.map((skill, si) => (
                                                                    <div
                                                                      key={si}
                                                                      className="bg-white rounded-lg border border-slate-200 px-3 py-2 text-xs min-w-[140px]"
                                                                    >
                                                                      <div
                                                                        className="text-slate-500 mb-1 truncate"
                                                                        title={skill}
                                                                      >
                                                                        {skill}
                                                                      </div>
                                                                      <div className="flex items-center gap-2">
                                                                        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                                                          <div
                                                                            className={`h-full rounded-full ${scoreColor(
                                                                              row.scores?.[si] ?? 0
                                                                            )}`}
                                                                            style={{
                                                                              width: `${
                                                                                ((row.scores?.[si] ?? 0) / 10) * 100
                                                                              }%`,
                                                                            }}
                                                                          />
                                                                        </div>
                                                                        <span className="font-bold text-slate-700">
                                                                          {typeof row.scores?.[si] === "number"
                                                                            ? row.scores[si].toFixed(1)
                                                                            : "—"}
                                                                        </span>
                                                                      </div>
                                                                    </div>
                                                                  ))}
                      
                                                                  {row.resumeUrl && (
                                                                    <a
                                                                      href={row.resumeUrl}
                                                                      target="_blank"
                                                                      rel="noreferrer"
                                                                      onClick={(e) => e.stopPropagation()}
                                                                      className="flex items-center gap-1.5 bg-slate-900 text-white rounded-lg px-3 py-2 text-xs font-semibold hover:bg-slate-700 transition-colors self-end ml-auto"
                                                                    >
                                                                      <ExternalLink size={12} /> Open CV
                                                                    </a>
                                                                  )}
                                                                </div>
                                                              </td>
                                                            </motion.tr>
                                                          )}
                                                        </AnimatePresence>
                                                      </React.Fragment>
                                                    );
                                                  })}
                                                </AnimatePresence>
                                              </tbody>
                                            </table>
                                            </div>
                                            </div>
                                            )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </main>

    {previewTarget && (
      <PreviewPanel
        key={`${previewTarget.kind}:${previewTarget.id}`}
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    )}
    {compareBaseId && (
      <ComparePanel
        baseCandidate={rowsWithTotals.find((r) => rowId(r) === compareBaseId)}
        candidates={rowsWithTotals}
        skills={skills}
        weights={activeWeights}
        onClose={() => setCompareBaseId(null)}
      />
    )}
    {results.length > 0 && (
      <ChatPanel
        key={chatEpoch}
        available={!processing}
        weights={activeWeights}
        offsetRight={previewTarget ? 584 : 24}
        onOpenSource={(src) =>
          setPreviewTarget(
            src.kind === "jd"
              ? { kind: "jd", id: "jd", name: src.name || jdName || "Job description" }
              : { kind: "cv", id: src.id, name: src.name }
          )
        }
      />
    )}
  </div>
);
}