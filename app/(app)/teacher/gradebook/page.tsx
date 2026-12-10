"use client";

import { useEffect, useState } from "react";
import StatusBadge from "@/components/StatusBadge";
import { formatDateTime } from "@/lib/format";
import Link from "next/link";
import { bootstrapUser } from "@/lib/auth";
import { listGradebook, listTeacherAssignments, listTeacherClasses } from "@/lib/api/teacher";
import { classifyProficiency } from "@/lib/learning/proficiency";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { userFacingError } from "@/lib/errors";

export default function TeacherGradebookPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [classOptions, setClassOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [assignmentOptions, setAssignmentOptions] = useState<Array<{ id: string; title: string }>>([]);
  const [error, setError] = useState("");
  const [classId, setClassId] = useState("");
  const [assignmentId, setAssignmentId] = useState("");
  const [page, setPage] = useState(1), [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    bootstrapUser()
      .then(async (ctx) => {
        const teacherId = String((ctx.teacherProfile as any)?.id ?? "");
        if (!teacherId) throw new Error("Teacher profile not found.");
        const [gradeRows, classes, assignments] = await Promise.all([
          listGradebook(teacherId, { page, classId, assignmentId }),
          listTeacherClasses(teacherId).catch(() => []),
          listTeacherAssignments(teacherId, ctx.userId).catch(() => []),
        ]);
        const nextClasses = classes.map((c: any) => ({ id: String(c.id), name: c.class_name ?? "Class" }));
        const nextAssignments = assignments.map((a: any) => ({ id: String(a.id), title: a.title ?? "Assignment" }));
        setClassOptions(nextClasses); setAssignmentOptions(nextAssignments);
        return gradeRows;
      })
      .then((result) => { setRows(result.rows); setTotal(result.total); })
      .catch((e) => setError(userFacingError(e)))
      .finally(() => setLoading(false));
  }, [page, classId, assignmentId]);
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
      <div className="qb-actions"><button className="qb-btn qb-btn-secondary" style={{ minHeight: 44 }} aria-label="Previous gradebook page" title="Previous gradebook page" disabled={loading || page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18}/></button><span>Page {page} · {total} result{total === 1 ? "" : "s"}</span><button className="qb-btn qb-btn-secondary" style={{ minHeight: 44 }} aria-label="Next gradebook page" title="Next gradebook page" disabled={loading || page * 50 >= total} onClick={() => setPage(page + 1)}><ChevronRight size={18}/></button></div>

      {error && <div className="qb-card qb-error">{error}</div>}
      <div className="qb-actions" style={{ flexWrap: "wrap" }}>
        <select aria-label="Filter class" style={{ minHeight: 44 }} value={classId} onChange={(event) => { setClassId(event.target.value); setPage(1); }}>
          <option value="">All classes</option>
          {classOptions.map((option) => (
            <option key={option.id} value={option.id}>{option.name}</option>
          ))}
        </select>
        <select aria-label="Filter assignment" style={{ minHeight: 44 }} value={assignmentId} onChange={(event) => { setAssignmentId(event.target.value); setPage(1); }}>
          <option value="">All assignments</option>
          {assignmentOptions.map((option) => (
            <option key={option.id} value={option.id}>{option.title}</option>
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
