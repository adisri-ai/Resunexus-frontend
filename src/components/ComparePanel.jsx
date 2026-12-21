import React, { useState, useMemo } from "react";
import { X, Search, ArrowLeftRight, Trophy } from "lucide-react";

const rowId = (r) => r.cv_id || r.cv_name;

export default function ComparePanel({
  baseCandidate,
  candidates = [],
  skills = [],
  weights = [],
  onClose,
}) {
  const [query, setQuery] = useState("");
  const [otherId, setOtherId] = useState(null);

  const otherCandidate = useMemo(
    () => candidates.find((c) => rowId(c) === otherId) || null,
    [candidates, otherId]
  );

  // Filter all other candidates by the search box
  const suggestions = useMemo(() => {
    const baseId = rowId(baseCandidate);
    const q = query.trim().toLowerCase();
    return candidates
      .filter((c) => rowId(c) !== baseId)
      .filter((c) => !q || (c.cv_name || "").toLowerCase().includes(q))
      .slice(0, 8);
  }, [candidates, baseCandidate, query]);

  if (!baseCandidate) return null;

  const baseTotal = Number(baseCandidate.total_score ?? 0);
  const otherTotal = otherCandidate ? Number(otherCandidate.total_score ?? 0) : 0;
  const totalDiff = baseTotal - otherTotal;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 flex items-center justify-center">
              <ArrowLeftRight size={18} className="text-indigo-600" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-base leading-tight">
                Compare Candidates
              </h3>
              <p className="text-xs text-slate-400">
                Skill-by-skill grade breakdown
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Selector */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Base CV */}
            <div className="bg-white rounded-xl border border-indigo-200 p-3">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-indigo-500 mb-1">
                Candidate A
              </p>
              <p className="text-sm font-semibold text-slate-800 truncate">
                {baseCandidate.cv_name}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                Total: <span className="font-semibold text-slate-800">{baseTotal.toFixed(2)}</span> / 10
              </p>
            </div>

            {/* Other CV search / selected */}
            <div className="bg-white rounded-xl border border-slate-200 p-3">
              <p className="text-[11px] uppercase tracking-wider font-semibold text-emerald-600 mb-1">
                Candidate B
              </p>
              {otherCandidate ? (
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-800 truncate">
                      {otherCandidate.cv_name}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Total: <span className="font-semibold text-slate-800">{otherTotal.toFixed(2)}</span> / 10
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setOtherId(null);
                      setQuery("");
                    }}
                    className="text-xs text-slate-400 hover:text-slate-700 font-medium px-2 py-0.5 rounded hover:bg-slate-100"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <div className="relative">
                  <Search
                    size={14}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    autoFocus
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Type other CV name..."
                    className="w-full pl-8 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                  />
                </div>
              )}
            </div>
          </div>

          {/* Search Suggestions */}
          {!otherCandidate && (
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden max-h-56 overflow-y-auto">
              {suggestions.length === 0 ? (
                <p className="px-4 py-3 text-xs text-slate-400">
                  No matching candidates found.
                </p>
              ) : (
                suggestions.map((c) => (
                  <button
                    key={rowId(c)}
                    onClick={() => setOtherId(rowId(c))}
                    className="w-full px-4 py-2.5 flex items-center justify-between text-left hover:bg-indigo-50/60 border-b border-slate-100 last:border-b-0 transition-colors"
                  >
                    <span className="text-sm font-medium text-slate-700 truncate pr-3">
                      {c.cv_name}
                    </span>
                    <span className="text-xs font-semibold text-slate-500 flex-shrink-0">
                      {Number(c.total_score ?? 0).toFixed(2)}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Comparison Table */}
        <div className="flex-1 overflow-y-auto p-6">
          {!otherCandidate ? (
            <div className="h-48 flex flex-col items-center justify-center text-center text-slate-400">
              <ArrowLeftRight size={28} className="mb-2 opacity-40" />
              <p className="text-sm font-medium text-slate-500">
                Search and select a second CV above to compare grades.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Overall Winner Banner */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
                  <Trophy size={16} className="text-amber-500" />
                  {Math.abs(totalDiff) < 0.01 ? (
                    <span>Both candidates are tied overall.</span>
                  ) : totalDiff > 0 ? (
                    <span>
                      <strong className="text-indigo-700">{baseCandidate.cv_name}</strong> leads by{" "}
                      <strong>+{totalDiff.toFixed(2)}</strong> pts overall
                    </span>
                  ) : (
                    <span>
                      <strong className="text-emerald-700">{otherCandidate.cv_name}</strong> leads by{" "}
                      <strong>+{Math.abs(totalDiff).toFixed(2)}</strong> pts overall
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500">
                  Weighted Total: <strong>{baseTotal.toFixed(2)}</strong> vs{" "}
                  <strong>{otherTotal.toFixed(2)}</strong>
                </div>
              </div>

              {/* Skill-wise Breakdown */}
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="text-left px-4 py-3 font-semibold">Skill / Criterion</th>
                      <th className="text-center px-3 py-3 font-semibold text-indigo-600 w-24">
                        Cand. A
                      </th>
                      <th className="text-center px-3 py-3 font-semibold text-emerald-600 w-24">
                        Cand. B
                      </th>
                      <th className="text-center px-3 py-3 font-semibold w-20">Diff</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {skills.map((skill, idx) => {
                      const a = Number(baseCandidate.scores?.[idx] ?? 0);
                      const b = Number(otherCandidate.scores?.[idx] ?? 0);
                      const diff = a - b;
                      const w = weights[idx] ?? 0;

                      return (
                        <tr key={skill} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <p className="font-medium text-slate-800">{skill}</p>
                            {weights.length === skills.length && (
                              <p className="text-[11px] text-slate-400">Weight: {w}</p>
                            )}
                            {/* Mini visual comparison bars */}
                            <div className="mt-1.5 space-y-1">
                              <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-indigo-500 rounded-full"
                                  style={{ width: `${Math.min(100, a * 10)}%` }}
                                />
                              </div>
                              <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className="h-full bg-emerald-500 rounded-full"
                                  style={{ width: `${Math.min(100, b * 10)}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td
                            className={`px-3 py-3 text-center font-semibold ${
                              a > b ? "text-indigo-700" : "text-slate-700"
                            }`}
                          >
                            {a.toFixed(1)}
                          </td>
                          <td
                            className={`px-3 py-3 text-center font-semibold ${
                              b > a ? "text-emerald-700" : "text-slate-700"
                            }`}
                          >
                            {b.toFixed(1)}
                          </td>
                          <td className="px-3 py-3 text-center">
                            <span
                              className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full ${
                                diff > 0
                                  ? "bg-indigo-50 text-indigo-700"
                                  : diff < 0
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-slate-100 text-slate-500"
                              }`}
                            >
                              {diff > 0 ? `+${diff.toFixed(1)}` : diff.toFixed(1)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}