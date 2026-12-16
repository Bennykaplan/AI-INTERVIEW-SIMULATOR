# AI Interview Simulator: problems in the spec

**Status: preliminary.** I couldn't open the full spec artifact, so this covers only the spec wording quoted in the assignment ("Practice a realistic behavioral interview by voice, then get specific feedback" and the MVP line). Add items from the full spec before submitting.

## 1. "Filler words" can't be measured reliably from a speech-to-text transcript

The MVP asks for a filler-word count, but the browser speech engines a class project would use (Chrome's Web Speech API, Safari's) are built to produce clean text. They routinely **drop "um", "uh" and "er"** before the app ever sees them. A transcript-based filler count will undercount, often to near zero. Measuring disfluencies properly needs raw audio and a disfluency-aware model (e.g. Whisper with verbatim prompting), which the spec never mentions. The requirement reads as if transcripts were a perfect record of speech, which is a typical AI-written assumption.

*What I did:* counted every filler the transcript keeps (like, you know, basically, actually, sort of, I mean…) and told the user plainly that "um/uh" may be missing.

## 2. "Pauses" assumes timing data that browser speech APIs don't provide

The Web Speech API returns text, not word-level timestamps. There's no direct way to know where in an answer a silence happened or how long it was. You can only infer gaps from when result events arrive, which depends on network and engine buffering. The spec lists pauses as a plain metric alongside word counts, with no hint that it's an approximation.

*What I did:* treated any 3+ second gap between recognition events as a pause, and measured time-to-first-word, labelled as approximate.

## 3. "Answer quality" is undefined

It's the headline metric, and the spec gives no rubric, scale or criteria. Two teams could build opposite things and both "meet the spec". Behavioral interviewing has a standard framework (STAR: Situation, Task, Action, Result) that the spec could have named and didn't.

## 4. "Rambling" is undefined

No threshold for length, time or repetition. Is a 3-minute answer rambling? A 90-second one that goes off-topic? Unspecified.

## 5. Always exactly "top 3 things to fix"

A fixed count regardless of performance. A strong candidate gets three manufactured problems; a weak one with eight serious issues gets three. The number is an aesthetic choice presented as a requirement, the kind of tidy round number generated specs like.

## 6. "Realistic" vs. one interviewer, optional role, no company

A realistic behavioral interview is shaped by the role, company and level. Making the role optional and having no company or seniority input means questions will be generic. "Realistic" and "optional target role" pull in opposite directions.

## 7. "Length" has no unit

Length in minutes? Number of questions? Number of follow-ups? Follow-ups make question count and time diverge, and the spec doesn't say which one the user controls.

## 8. "Live follow-ups" vs. the "Speed" ranking criterion

Real follow-ups need an LLM call after every answer: transcription, then generation, then text-to-speech. That adds seconds of dead air per turn, which the ranking rubric penalises ("AI responses come back without long, unexplained waits"). The spec and rubric conflict without acknowledging it.

## 9. Voice-first vs. "works everywhere"

Speech recognition isn't supported in Firefox and is unreliable on some mobile browsers, and many sandboxed hosts block the microphone. A voice-only MVP can't also "work everywhere" unless typing is allowed as a fallback. The spec doesn't mention one.

## 10. No privacy or consent requirement

The app records people's voices and stores interview content, which can be personal. The spec says nothing about consent, storage or deletion.
