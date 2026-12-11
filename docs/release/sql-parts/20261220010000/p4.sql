insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('teacher-dashboard', 'Use your teacher dashboard', 'See what needs you, how each class is doing, and set remedial practice for weak areas.',
$g$# Use your teacher dashboard

![The teacher dashboard](/help-images/teacher-home.webp)

Your **Dashboard** opens when you sign in.

## What is on it

- **Needs your attention**: due dates, low completion and weak topics.
- **Class performance**: averages once learners finish work.
- **Assignments**: what is active, scheduled, draft or closed.
- **Recent grades** and **Subjects you teach**, each with **Assign**.

## Set remedial practice

1. Find the **Weak Indicators** section: the curriculum points learners are finding hard.
2. Open one and select the learners it affects.
3. Press **Create remedial practice**.
4. Give it a title and instructions, and choose the number of questions and the time limit.
5. Press **Publish Remedial Practice**.

The questions are chosen from approved easy and medium questions for that point, in practice mode.$g$,
'classes', array['teacher']::text[], 41, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('schedule-classwork', 'Schedule classwork', 'Set quick work for a whole class, a group or one learner on a chosen day, with a target score.',
$g$# Schedule classwork

**Schedule classwork** is the quickest way to set work for a particular day.

## Steps

1. Open **Schedule classwork** in the menu.
2. Choose the **Class**.
3. Under **Who is this for?**, choose the whole class, selected students or one student.
4. Pick the **Assignment date** on the calendar.
5. Choose the **Subject** and the number of questions.
6. If you wish, set a **Target score** and a recognition badge or certificate. This recognition is not money.
7. Press **Publish**.

Learners see the work in [their learning plan](help:student-learning-plan).

## Follow it up

**Class scheduled results** shows who finished, who was on time and who met the target. **Needs follow-up** lists overdue work first, then the lowest scores, with a button to schedule revision.

Export the results as CSV or Excel, or press **Print / PDF**.

Pressing publish twice does not make a duplicate.$g$,
'assignments', array['teacher']::text[], 38, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('gradebook-and-submissions', 'Read the gradebook and a learner''s answers', 'Filter results by class or assignment and open one submission to see where help is needed.',
$g$# Read the gradebook and a learner's answers

## Open the gradebook

1. Open **Gradebook** in the menu.
2. Use **Filter class** and **Filter assignment** to narrow the list.

Each line shows the student, score, percentage, status, proficiency and when it was graded.

## Look at one learner's work

Press **View** on a line. You see the answers and **Indicator evidence**: which curriculum points were correct and which need support.

## What next

- [Set remedial practice](help:teacher-dashboard) for the weak points.
- [Create another assignment](help:create-an-assignment).

You see only learners in your own classes.$g$,
'assignments', array['teacher']::text[], 61, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('teacher-question-banks', 'Browse the question bank', 'Look through questions by grade, subject, topic and difficulty before you set work.',
$g$# Browse the question bank

1. Open **Question Banks** in the menu.
2. Choose the curriculum, grade and subject.
3. Filter by text, question type, status or difficulty.

The list is for reading. To use questions, [create an assignment](help:create-an-assignment) or [assign by topic](help:assign-by-topic). To try questions as a learner would, open **Practise questions**.

If the page says there is no curriculum, the curriculum for your country has not been published yet. [Ask us](help:contact-support).$g$,
'practise', array['teacher']::text[], 25, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('review-questions', 'Review questions as a subject expert', 'Apply to be a reviewer, pick questions from the pool, decide on them and follow your earnings.',
$g$# Review questions as a subject expert

Experienced teachers check questions before learners see them.

## Apply

1. When you sign up as a teacher, tick the box to apply, or find the card **Become a QuizBox reviewer** on your teacher dashboard and press **Apply**.
2. List the subjects you can review (up to 6), the levels you teach, your qualifications and your years of experience.
3. Press **Submit application**. You get a notification when there is a decision.

## Review

After approval, **SME Reviews** appears in your menu.

1. In the **Review pool**, see the questions waiting in your subjects and the fee for each.
2. Choose how many to **Pick**. They become yours alone.
3. Open a question. Check the facts, the answer, the explanation and the curriculum match.
4. Write review notes, tick the confirmation and choose **Approve**, **Needs Revision** or **Reject**.

Questions you do not finish go back to the pool after the time shown and are not paid.

## Your record and pay

Your workspace shows reviews completed, decisions, how often senior review changed them, and your earnings. Assigning a question does not earn money; a completed eligible review does. **Reviewer Policy** explains how reviewers are chosen, paced and paid.$g$,
'practise', array['teacher', 'sponsor']::text[], 26, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('school-classes-and-learners', 'Manage classes, teachers and learners', 'Reassign a class to another teacher, move learners, archive a class and find anyone in your school.',
$g$# Manage classes, teachers and learners

![The school overview](/help-images/school-overview.webp)

Open the **School** workspace.

## Classes

1. Open **Classes** and search by class or teacher, or filter by grade and status.
2. **Reassign teacher** gives a class to another teacher.
3. Open the class's learners to **Transfer** a learner to another class.
4. **Archive** closes a class. Results and history are kept.

## Teachers

**Teachers** lists your teaching staff with their classes and enrolments.

## Learners

**Learners** lists learners by name, class and grade, with the date they joined. Search or filter by class.

## How people get into your school

- A teacher chooses the school when signing up, and creates classes.
- Learners join a class with its [class code](help:join-a-class).
- Young learners are [added by their teacher](help:add-young-learners).$g$,
'classes', array['school']::text[], 42, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('school-performance', 'Read your school''s performance', 'Results by grade, class and subject, and what the Needs attention list tells you.',
$g$# Read your school's performance

## Overview

**Overview** shows learners, teachers and classes, average performance (the latest result for each learner), assignment completion and a **Needs attention** list: low results, classes without a teacher, empty classes and idle teachers.

## Performance

**Performance** breaks results down by grade, class and subject, with weak areas.

- Groups with only a few assessed learners are marked as **early evidence**. Treat them with care.
- A weak area appears once it has at least 5 responses.

If the page says results are not available yet, school-level results are not enabled for your account; you still see enrolment by class. [Ask us](help:contact-support).$g$,
'classes', array['school']::text[], 43, 'published', now()) on conflict (slug) do nothing;
