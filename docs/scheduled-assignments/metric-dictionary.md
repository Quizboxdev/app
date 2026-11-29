# QuizBox Scheduled Assignments & Learning Intelligence — Metric Dictionary

**Metric Version:** `1.0.0`  
**Single Source of Truth:** [`lib/scheduled-assignments/metrics.ts`](../../lib/scheduled-assignments/metrics.ts)  
**Default Timezone:** `Africa/Accra` (configurable per profile)

| Metric | Formula & Source | Denominator / Edge Cases |
|---|---|---|
| **Assignments due (to date)** | Distinct non-cancelled `scheduled_assignment_allocations` in selected `[start_date, end_date]` where `status = 'completed'` or `due_at < now`. | Excludes future scheduled items whose deadline has not passed. |
| **Completed on time** | `status = 'completed' AND completed_late = false`. | Based on `submitted_at <= due_at`. |
| **Completed late** | `status = 'completed' AND completed_late = true`. | Labelled `Late` in UI and exports. |
| **Completion rate** | `(completedOnTime + completedLate) / dueToDate * 100`. | Returns `null` (`N/A`) when `dueToDate = 0`. |
| **On-time completion rate** | `completedOnTime / dueToDate * 100`. | Returns `null` (`N/A`) when `dueToDate = 0`. |
| **First-attempt average** | `SUM(score) / SUM(total_marks) * 100` across first valid graded attempts (`is_first_for_allocation = true`). | Pooled mark-weighted average (not unweighted mean). Labelled as QuizBox practice performance, not official school grades. |
| **Reward target qualification** | `correct_count * 100 >= total_count * min_score_pct`. | Exact integer-scaled comparison; rounded display percentages never falsely qualify. |
| **Subject status** | `Not studied yet` (0 attempts); `Not enough data` (< 10 questions or < 2 attempts); `Doing well` (>= 80%); `Keep practising` (60–79.99%); `Needs attention` (< 60%). | Sorted by attention needed (`Needs attention` first). |
| **Active study time** | `SUM(active_seconds) / 60` from deduplicated, bounded (`<= 120s` per heartbeat) `learning_activity_intervals`. | Returns `null` (`Not measured`) when no telemetry intervals exist for legacy activity. |
| **Days studied** | Distinct `local_date` values with `>= 60` active seconds or a submitted attempt. | Timezone-aware local dates. |
| **Cash vs Non-cash rewards** | Cash stored in integer minor units (`GHS` pesewas) and summed separately from non-cash reward counts. | Never combined into a single numeric balance. |
