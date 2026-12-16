# AI Interview Simulator: problems in the spec

This covers the full **v1 spec** ("AI Interview Simulator — v1 Spec", Dec 8, 2026), not only the
one-line MVP. Each item says what is wrong and what this build does about it. Rule numbers
(A3, I6, F4…) are the spec's own.

## Contradictions inside the spec

### 1. "A turn ends only when the user clicks Done answering" vs "the turn ends at 3:00"
I2 says a turn ends **only** on *Done answering* and that nothing else ends it. I6 then says the turn
ends at 3:00. Both cannot be true.
*What we did:* I6 wins as a hard limit. At 2:30 the user gets a warning, and at 3:00 the answer is
submitted as if they had pressed Done. Silence never ends a turn.

### 2. "Feedback on vocal tone and delivery" is out of scope, but three of the four measures are delivery
"Not required in v1" excludes feedback on delivery. Filler words, rambling and time to start (F3)
are delivery feedback.
*What we did:* we built the four measures F3 asks for and nothing else about voice. There is no tone,
pitch or emotion analysis.

### 3. "Feedback during the interview" is "not required", while F1 forbids it
The "Not required" list makes in-interview feedback optional. F1 and I5 forbid it ("No feedback is
given during the interview", "It shows no scores"). The "not required" line reads like boilerplate
added without checking it against the rules.
*What we did:* no scores or hints appear during the interview.

### 4. "Role-specific interviews" are out of scope, yet "the questions fit that role"
S2 asks for questions tailored to the target role. "Not required in v1" rules out role-specific
interviews.
*What we did:* we read it as behavioral questions chosen and phrased for the role, not technical
questions.

### 5. "Retry once, then save as failed" vs "an interview ended early still gets a report"
On an AI error, the failure table says to retry once and then mark the **whole interview** failed.
I7 and the "connection lost" row say answers already given are kept and reported. One failed
follow-up generation should not throw away four good answers.
*What we did:* one retry on the server. If it still fails, the built-in question engine asks the
next question and the interview continues. That is recorded in the AI call log, so the team can see
the fallback happened. The interview is marked failed only when there is nothing left to report.

### 6. I4's 5-second limit vs "retry once"
I4 says the interviewer must start speaking within 5 s of *Done answering*. A follow-up needs the
transcript, an LLM call and speech synthesis, and a single retry after a timeout already uses up
the 5 s.
*What we did:* the page waits 4 s for the AI, then uses the rules engine's follow-up. The server
retries only on fast errors (5xx or overload), never after a timeout.

### 7. "Six screens" is the wrong count
The Screens section says there are six (Sign-in, Setup, Interview, Report, History, Team view).
But A1 also requires a **landing page** that works signed out, and A4 requires a **notice** screen
before Setup. That makes at least eight.

### 8. Two roles with identical powers
A5 defines Team and Instructor accounts. Both see every interview and both skip the cap. The spec
gives them no difference at all, so the second role exists in name only.
*What we did:* both roles exist, set from two email lists (A6), and behave the same, as written.

### 9. Answers may run 3 minutes, but anything over 2 is flagged
I6 allows 3:00 per answer and warns at 2:30. The "Answer length" measure flags anything over
**2:00**. A user who heeds the 2:30 warning has still been flagged for the last 30–60 seconds.
*What we did:* the report flags at 2:00 as F3 says, and the warning text tells the user to wrap up.

## Requirements that can't be met as written

### 10. Counting "um" and "uh" from a browser transcript (acceptance check 6)
Check 6 says five "um"s must be counted as 4–6. The speech-to-text engines a browser offers (Chrome
and Safari's Web Speech API) are built to produce clean text and routinely **delete "um" and "uh"**.
A truthful count is often 0. Counting disfluencies needs raw audio and a verbatim model. The spec
never says which speech-to-text to use, and assumes transcripts record speech perfectly.
*What we did:* we count every spec filler that reaches the transcript and say on the report that
"um/uh" may be under-counted by the browser. The audio is saved (H2), so a verbatim model could
re-run it later (D2).

### 11. "Like (as filler)" is a judgment, not a count
The measure is defined as a count, but telling filler "like" from the verb or the preposition
("I like Python", "like a database") needs understanding, not counting.
*What we did:* a pattern that skips the common non-filler uses ("like to", "like a", "like the"…).
It is approximate.

### 12. "Rambling: the analyzer judges so" is circular
The definition is "when the analyzer judges so", which defines the measure by itself.
*What we did:* we made it concrete. An answer is flagged when it repeats a phrase (the same four
words twice) or never reaches a result. The report quotes where.

### 13. The acceptance checklist can't be run by one user in one day
Checks 5, 7, 8, 12 and 13 each need an interview, and check 9 needs three already done that day.
A single ordinary account hits the 3-per-day cap (A3) before the checklist is finished, and staff
accounts are exempt, so they can't test the cap.

### 14. "Calendar day" has no time zone
A3 resets "per calendar day" without saying whose day. With a server in UTC, a New York student's
allowance resets at 7 PM.
*What we did:* the day is America/New_York (configurable), and the reset time shown on the Start
button is in the user's local time.

### 15. "Works everywhere: usable on a phone" vs "Supported: laptop or desktop"
The ranking rubric rewards working on a phone. The spec supports only Chrome, Edge and Safari on a
laptop or desktop. Phone browsers' speech recognition is unreliable, and voice-only answers (I2)
leave a phone user with no fallback.
*What we did:* every screen fits a 390 px phone. Voice works on Android Chrome, and the Setup screen
says plainly when a browser can't do it.

## Implausible or risky choices

### 16. A Delete button that deletes nothing
H3 and A4 make "delete" hide an interview only from the user. The team keeps the recording and the
transcript forever, and nothing in the spec ever erases them. Users will reasonably think their
voice recording is gone. A button labelled "Delete" that keeps the data is a privacy problem, and
in many jurisdictions a legal one.
*What we did:* exactly what the spec says, with the notice (A4) spelling it out before first use.
The button's confirmation repeats that the team keeps a copy.

### 17. Deleting would reset the daily cap
The spec says the cap counts interviews started, and says nothing about deleted ones. Counting only
what the user can see turns Delete into an unlimited-interviews button.
*What we did:* deleted interviews still count. Failed ones don't, as the spec says.

### 18. Exactly three fixes, always (acceptance checks 5 and 7)
F4 and check 5 demand exactly 3 fixes, each pointing at a specific answer. Check 7 ends after **one**
answer, so all three fixes point at the same 20-second answer. A strong candidate gets three
manufactured problems, and a weak one with eight problems is told about three. The tidy number
comes first and the content has to fit it.
*What we did:* real problems first, ranked by impact. If fewer than three exist, polish suggestions
fill the gap, and each one names the answer it applies to.

### 19. "1 or 2 follow-ups" after **every** answer
I3 makes a follow-up mandatory even after a complete answer. Real interviewers move on when an
answer is complete, so a forced follow-up makes the interview less realistic, which is the
product's first goal.
*What we did:* the first follow-up is always asked, and it refers to something specific the user
said. The second is asked only if there is still a gap.

### 20. Follow-up answers are judged by the main-answer yardstick
F3 applies "Answer length: flagged under 30 seconds" to **each** answer. A good answer to a
follow-up ("What was the number?") takes ten seconds, so every follow-up answer is flagged as too
short.
*What we did:* the measure is shown for every answer, as required, but the report's fixes consider
only main answers for "too short".

### 21. The AI call log assumes a transcription call that may not exist
The AI call log lists a "transcription" step with cost. With the browser's built-in speech
recognition, which is free and already part of the voice flow, there is no transcription API call
to log or price.
*What we did:* the step exists in the schema and is logged when it happens. With browser speech
recognition, the cost column for it is honestly zero.

### 22. "Recordings go only to the AI services that process them" (P4) vs browser speech recognition
In Chrome, the Web Speech API sends the microphone audio to Google's servers. The spec's privacy
rule doesn't mention that the transcription provider is the browser vendor.
*What we did:* the Help page and README say so.

### 23. A closed tab can't produce "a report within 60 seconds"
F1 times the report from "the interview ending", and the connection-lost row says such interviews
appear as ended early. If the tab is closed, nothing is running to produce the report.
*What we did:* an interview abandoned for 45 minutes is marked "Ended early". Its report is built
the first time it is opened from History, from the saved answers.

## Leftover artifacts

### 24. "@Someone" as the author
The header reads "Dec 8, 2026 · @Someone", an unfilled template placeholder.

### 25. Mock-ups referenced but not present
"These mock-ups show layout only, and every name and number in them is sample data", but the text
contains no mock-ups to look at.

### 26. "Landing page" is never defined
A1 says nothing beyond the landing page works signed out, and acceptance check 1 expects the
**sign-in** page. The spec never says whether these are the same page, or what a landing page shows
to someone who isn't signed in.
*What we did:* the sign-in page is the landing page. It says what the product does, and offers one
button.
