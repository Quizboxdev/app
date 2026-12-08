"use client";

import { useEffect, useState } from "react";
import StatusBadge from "@/components/StatusBadge";
import { formatDateTime } from "@/lib/format";
import Link from "next/link";
import { useUserContext } from "@/components/WorkspaceProvider";
import { listGradebook, listTeacherAssignments, listTeacherClasses } from "@/lib/api/teacher";
import { classifyProficiency } from "@/lib/learning/proficiency";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { userFacingError } from "@/lib/errors";

export default function TeacherGradebookPage() {
  const userContext = useUserContext();
  const [rows, setRows] = useState<any[]>([]);
  const [classNames, setClassNames] = useState<Record<string, string>>({});
  const [assignmentTitles, setAssignmentTitles] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [classId, setClassId] = useState("");
  const [assignmentId, setAssignmentId] = useState("");
  const [page, setPage] = useState(1), [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    Promise.resolve(userContext)
      .then(async (ctx) => {
        const teacherId = String((ctx.teacherProfile as any)?.id ?? "");
        if (!teacherId) throw new Error("Teacher profile not found.");
        const [gradeRows, classes, assignments] = await Promise.all([
          listGradebook(teacherId, { page, classId, assignmentId }),
          listTeacherClasses(teacherId).catch(() => []),
          listTeacherAssignments(teacherId, ctx.userId).catch(() => []),
        ]);
        setClassNames(Object.fromEntries(classes.map((c: any) => [c.id, c.class_name ?? "Class"])));
        setAssignmentTitles(Object.fromEntries(assignments.map((a: any) => [a.id, a.title ?? "Assignment"])));
        return gradeRows;
      })
      .then(setRows)
      .catch((e) => setError(userFacingError(e)))
      .finally(() => setLoading(false));
  }, [page, classId, assignmentId, userContext]);
  const visible = rows.filter((row) => (!classId || row.class_id === classId) && (!assignmentId || row.assignment_id === assignmentId));

  return (
    <>
      <div className="qb-page-head">
        <div>
          <h1>Gradebook</h1>
          <p>Assessment outcomes across your classes.</p>
        </div>
      </div>
      {!loading && !visible.length && <p>No submissions match these filters.</p>}
      <div className="qb-actions"><button className="qb-btn qb-btn-secondary" style={{ minHeight: 44 }} aria-label="Previous gradebook page" title="Previous gradebook page" disabled={loading || page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18}/></button><span>Page {page}</span><button className="qb-btn qb-btn-secondary" style={{ minHeight: 44 }} aria-label="Next gradebook page" title="Next gradebook page" disabled={loading || rows.length < 50} onClick={() => setPage(page + 1)}><ChevronRight size={18}/></button></div>

      {error && <div className="qb-card qb-error">{error}</div>}
      <div className="qb-actions" style={{ flexWrap: "wrap" }}>
        <select aria-label="Filter class" style={{ minHeight: 44 }} value={classId} onChange={(event) => { setClassId(event.target.value); setPage(1); }}>
          <option value="">All classes</option>
          {[...new Set(rows.map((row) => row.class_id).filter(Boolean))].map((id) => (
            <option key={id} value={id}>{classNames[id] ?? "Class"}</option>
          ))}
        </select>
        <select aria-label="Filter assignment" style={{ minHeight: 44 }} value={assignmentId} onChange={(event) => { setAssignmentId(event.target.value); setPage(1); }}>
          <option value="">All assignments</option>
          {[...new Set(rows.map((row) => row.assignment_id).filter(Boolean))].map((id) => (
            <option key={id} value={id}>{assignmentTitles[id] ?? "Assignment"}</option>
          ))}
        </select>
      </div>

      <div className="qb-card qb-table-wrap">
        <table className="qb-table">
          <thead>
            <tr>
              <th>Student</th>
              <th>Score</th>
              <th>Percentage</th>
              <th>Status</th>
              <th>Proficiency</th>
              <th>Graded</th>
              <th><span className="qb-sr-only">Detail</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.id}>
                <td>{row.student_name ?? row.student_email ?? "Student"}</td>
                <td>
                  {row.score}/{row.total_marks}
                </td>
                <td>{Math.round(Number(row.percentage ?? 0))}%</td>
                <td>{row.status ? <StatusBadge status={row.status} /> : null}</td>
                <td>{classifyProficiency(Number(row.percentage ?? 0))}</td>
                <td>
                  {formatDateTime(row.graded_at, "")}
                </td>
                <td><Link href={`/teacher/submissions/${row.attempt_id}`}>View</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
