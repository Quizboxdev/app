insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('sponsor-account-and-verification', 'Your sponsor account and verification', 'Create a sponsor account, what verification is for, and what you can do before and after it.',
$g$# Your sponsor account and verification

## Create the account

1. [Create your account](help:create-your-account) and choose **Sponsor or organization**.
2. Say who is signing up: an organization, yourself as an individual sponsor, or an alumni or old students' association.
3. Give the name, the contact person and the contact email.

## Verification

QuizBox checks who is behind each sponsor before the sponsor's name is placed next to work for children. Staff verify what they can confirm outside QuizBox, such as a registration, a website or a person they can telephone. If we decline, you are told why.

Your dashboard shows your verification state. To ask about it, use the sponsor enquiry on the [contact page](/contact) or [send a support request](help:contact-support).

## What you can do now

You can already [run a challenge or a competition](help:sponsor-a-challenge) and share the link. For a sponsored competition that we set up with you, contact the QuizBox team.$g$,
'getting-started', array['sponsor']::text[], 14, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('sponsor-dashboard', 'Your sponsor dashboard', 'What the figures mean: sponsorships, registrations, completion, scores and reach.',
$g$# Your sponsor dashboard

The **Dashboard** reports on competitions that QuizBox has linked to your organization.

- **Active sponsorships** and the total committed.
- **Registrations** and the **drop-off rate**.
- **Participation funnel**: registered, started, completed.
- **Score distribution** and **Question performance**.
- **Reach by market and institution**.

Until a sponsorship is linked, the sections are empty. Quizzes you create yourself have their own **Results** tab in **Challenges**.

A fuller sponsor workspace, for choosing content and oversight of a sponsored competition, is being prepared and is not open yet.$g$,
'challenges', array['sponsor']::text[], 205, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('repeat-assignments', 'Repeat an assignment every week', 'Send a fresh copy of a test to your class each week, then pause or stop it when you like.',
$g$# Repeat an assignment every week

## Set it up

1. Start [Assign by topic](help:assign-by-topic) and choose **Every learner in the class**.
2. Under **Repeat**, tick **Send a fresh copy of this to the class every week**.
3. Choose the day, the time (Ghana time) and how long learners have to finish.
4. Publish. The first copy goes out now; the first repeat is the next chosen day at least a day away.

Each repeat draws fresh questions from the same subjects and topics. If a week cannot be sent, for example because a topic runs short, it is skipped and you are told.

## Manage it

Open **Repeating assignments** to **Pause**, **Resume** or **Stop**. Copies already sent stay with the class.$g$,
'assignments', array['teacher']::text[], 39, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('build-a-mock-exam', 'Build a mock exam', 'Build an exam from several years round by round, publish it, give it to a class and read the results.',
$g$# Build a mock exam

## 1. The details

1. Open **Mock exams** and press **New mock exam**.
2. Enter the name, purpose, curriculum, the **target year**, the number of questions, the time allowed and the attempts.
3. Press **Create exam and add rounds**.

## 2. The rounds

A round takes questions from one topic of one year. Rounds may use the target year and earlier years of the same stage.

1. Choose the year, subject, topic and number of questions, then **Add round**.
2. For each round, **Choose automatically** or **Choose by hand**.
3. Continue until the exam reaches its size. A round marked **Short** has too few approved questions: ask for fewer, or change the topic or year.

## 3. Review and publish

Read the **Readiness** box and press **Publish**. A published version never changes. You can edit and publish the next version.

## 4. Give it to a class

Under **Share**, choose a class at the right stage, set when it opens and closes, and press **Assign to this class**. Learners find it in their assignments.

## 5. Results

The **Results** step shows completion, scores, question-by-question results and each learner's answers. **Download CSV** or **Download Excel**. The file holds learners' names: keep it safe.$g$,
'assignments', array['teacher', 'sponsor']::text[], 45, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('share-a-mock-exam', 'Share or sell a mock exam', 'Give a mock exam to your family, share it by a paid link, or sell it on the Marketplace.',
$g$# Share or sell a mock exam

Publish the exam first. See [build a mock exam](help:build-a-mock-exam).

## Give it to your family

Under **Share**, choose your children and press **Give**. It is free. Each child finds a private copy under **My mock exams** for 90 days. You can **Take back** an exam.

## Share it by link

For a group outside your family. Each person signs in with a learner account and takes one place.

1. Choose how many places and when the link closes.
2. Pay from your Coins, 1 Coin for each place (1 Coin is GHS 1). Places not used are not refunded.
3. Copy the link and send it.

You see results as Joiner 1, 2, 3 without names.

## Sell it

1. Set up your [seller account](help:sell-question-sets).
2. Under **Share**, switch on selling, set a price from GHS 5 to GHS 200 and write what buyers read.
3. **Prepare the listing**, then **Send for review**.

You receive 60% of each sale. You see buyers as Buyer 1, 2 without names.$g$,
'assignments', array['teacher', 'sponsor']::text[], 46, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('interschool-for-learners', 'Take part in an inter-school competition', 'Register or be entered by your school, sit each round once, and see results and certificates.',
$g$# Take part in an inter-school competition

## Get in

- Your school may enter you. You then see the competition under **Inter-school** in your menu.
- Where learners may register, open the competition or the link your school shared, choose your division and school, read the rules, tick the box and register. Your school may need to confirm your place. If all places are taken you join a waiting list.

Accounts managed by a teacher or parent cannot register themselves.

## Sit a round

1. Open **Inter-school** and press **Start** when the round is open.
2. **You can take a round once.** The timer starts when you press **Start the round** and cannot be paused.
3. Answers are saved as you go. If your connection drops, they are kept on your device and sent when you reconnect.
4. Press **Submit**.

## Results

Results appear when the round is finalised. If something is wrong with your result, press **Dispute** and explain. Certificates appear under **Certificates** after the final results, when certificates are switched on.$g$,
'challenges', array['student']::text[], 81, 'draft', null) on conflict (slug) do nothing;
