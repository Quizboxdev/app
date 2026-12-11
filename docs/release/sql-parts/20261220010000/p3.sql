insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('create-your-account', 'Create your account and sign in', 'Sign up, confirm your email, finish setting up your account and sign in next time.',
$g$# Create your account and sign in

![The create account form](/help-images/create-account.webp)

## Sign up

1. Go to www.quizbox.io and choose to create an account.
2. Fill in your **Full name** and your **Country**. The country decides which curriculum you see.
3. Under **I am a**, choose **Student**, **Teacher**, **Parent or guardian** or **Sponsor or organization**.
4. Enter your **Email** and a **Password** of at least 6 characters. **Suggest a password for me** makes one for you.
5. Create the account. If you are asked to confirm your email, open the message from QuizBox and follow the link.

## Finish setting up

The first time you sign in, QuizBox asks a few more questions.

- **Students** choose their education level and class.
- **Teachers** choose the subjects they teach and their school. The school is required. You can also apply to review questions; that needs approval.
- **Parents and guardians** enter a contact email and, if they wish, a phone number.
- **Sponsors and organizations** say who is signing up: an organization, an individual sponsor, or an alumni or old students' association, then give the name and contact details.

## Sign in next time

![The sign-in page](/help-images/sign-in.webp)

1. Open the sign-in page.
2. Enter your **Email or username** and your password. Children whose teacher or parent made the account use a username.
3. Forgot it? See [reset a forgotten password](help:reset-password).

## Children under 13

Children under 13 do not sign up by themselves. A [teacher](help:add-young-learners) or a [parent](help:add-a-child) makes the account.$g$,
'getting-started', array['everyone']::text[], 3, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('your-account-and-profile', 'Your account and profile', 'See your details, change your class, school or subjects, change country and turn on notifications.',
$g$# Your account and profile

Open **Account**. It is in the menu under **Me** for learners, and at the top of the page for everyone.

## What you see

- **Identity**: your name, email and role.
- **Market**: the country whose curriculum you use.
- Your **Student Profile** or **Teaching Profile**, if you have one.

## Learners: change your class level, school or subjects

1. Under your profile, press **Edit profile**.
2. Read the message. You can make **two such changes in six months**; the page shows how many you have left.
3. Change the class level, school or subjects and press **Save changes**.

Closing the box without saving does not use a change. Your results and the classes you joined stay as they are. If a teacher or guardian manages your account, they change these details for you.

## Teachers: change your details

When profile editing is open, **Edit profile** lets you change your name, school, subjects and the grades you teach. If your school's administrator set your school, you cannot change it here.

## Change country

1. Under **Change country**, choose the new country and say why.
2. Press **Request change**.

QuizBox reviews the request. Your curriculum stays the same until then.

## Notifications on this device

Under **Notifications on this device**, press **Turn on** to be told on this phone or computer when an assignment is due or a result is ready. See [notifications](help:notifications).$g$,
'account', array['everyone']::text[], 59, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('student-learning-plan', 'Your learning plan', 'Set a daily study goal and see the work your teacher or parent scheduled for each day.',
$g$# Your learning plan

**My Learning Plan** in the menu shows work that has been scheduled for particular days, usually by your teacher.

## Set a daily goal

1. Open **My Learning Plan**.
2. Under **Daily study goal**, type a number of minutes from 5 to 180.
3. Press **Save goal**.

## Do the work

- **Today** shows what is for today. Press **Start**, or **Continue** if you began it.
- **Upcoming** shows work for later days. It says when it opens.
- **History** shows what you finished. Press **View results**.

Each item shows who gave it, how many questions it has and when it is due. If a target score was set, you see it, and whether you reached it. A reward promised by a parent is shown with its state; QuizBox records the promise, and the parent gives the reward.

If there is nothing for today, [practise a subject](help:practice-session).$g$,
'assignments', array['student']::text[], 34, 'published', now()) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('parent-learning-summary', 'The parent learning summary', 'Ask for a guardian link, then see your child''s work, scores, study time and rewards, and download them.',
$g$# The parent learning summary

![The parent learning summary](/help-images/parent-summary.webp)

The learning summary is the **Parent view** in the menu of a parent or sponsor account.

## Link your child

1. Open **Parent view**.
2. Under **Link your child to get started**, type your **Child's email**, the one they sign in with on QuizBox.
3. Press **Request guardian link**.

Your child's information appears once the link is verified. A child who signs in with a username has no email address; for them, use the [Family workspace](help:parents-and-family-workspace).

## Read the summary

Choose the child and the **Time period**: today, this week, the last 7 days, this month or your own dates.

- **Assignments done**: finished work compared with the work that has fallen due.
- **First-try average**: how your child did on the first attempt. This is QuizBox practice, not an official school grade.
- **Active study time** and days studied.
- **Today's learning**, **What to do next** and a **Subject report** with topics.
- **Rewards** you promised, and whether you have given them.

You can set a **Daily study goal (minutes)** for your child.

## Download

- **Export summary** saves the chosen child's figures as a spreadsheet file (CSV).
- **Export all children** compares them side by side.

Next: [set practice for your child](help:schedule-learning-for-your-child).$g$,
'account', array['sponsor']::text[], 56, 'draft', null) on conflict (slug) do nothing;

insert into public.help_articles(slug, title, summary, body, category, audiences, sort_order, state, published_at)
values ('schedule-learning-for-your-child', 'Set practice for your child', 'Plan short practice for chosen days, add a target and a promised reward, then mark rewards as given.',
$g$# Set practice for your child

You need a [verified guardian link](help:parent-learning-summary) first.

## Plan a day

1. Open **Parent view**, then press **Schedule learning**.
2. Choose your child and the day: today, tomorrow or a date you pick.
3. Choose a subject and how many questions, or choose one of the **Ready-made packages**.
4. Set a **Minimum score** if you want a target.
5. Choose a reward type: **Target only (no reward)**, **Cash promise (GHS)** or **Gift or privilege**.
6. Under **More options**, you can choose a topic, a difficulty and repeat days.
7. Press **Add to plan**. Add more subjects if you like.
8. Press **Schedule assignments**.

Your child sees the work in [their learning plan](help:student-learning-plan).

## Rewards are your promise

QuizBox records the promise and tells you when the target is met. It does not move any money. When you have given the reward, open **Parent view** and press **Mark as given**.

## Change the plan

Under **Scheduled assignments** you can **Pause**, **Resume** or **Cancel** an item.

If a subject shows no questions for your child's class, questions for that class are still being prepared.$g$,
'assignments', array['sponsor']::text[], 62, 'draft', null) on conflict (slug) do nothing;
