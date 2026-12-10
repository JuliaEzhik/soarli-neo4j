/**
 * Paraphrase eval corpus (Appendix A). NEVER reuse these strings as registry examples/seeds.
 * Format expectations are checked by nl/eval tests.
 */
export type CorpusTag = "casual" | "colloquial" | "indirect" | "de" | "typo" | "notes" | "canonical";

export interface CorpusCase {
  /** Expected agent, or "graph" when a graph read should win. */
  agent: string;
  intent?: string;
  graphKind?: string;
  phrase: string;
  tags?: CorpusTag[];
}

/** Parse appendix lines: `agent[/graphKind][:intent] | phrase` */
export function parseCorpusLine(line: string): CorpusCase | null {
  const raw = line.trim();
  if (!raw || raw.startsWith("#")) return null;
  const bar = raw.indexOf("|");
  if (bar < 0) return null;
  const left = raw.slice(0, bar).trim();
  const phrase = raw.slice(bar + 1).trim();
  if (!phrase) return null;
  if (left.startsWith("graph/")) {
    return { agent: "graph", graphKind: left.slice("graph/".length), phrase };
  }
  const [agent, intent] = left.split(":");
  return { agent, intent: intent || undefined, phrase };
}

const APPENDIX_A = `
manager | hi there
manager | hey soarli, you around?
manager | thanks, that helps a lot
manager | what can you actually do for me?
manager | how does this whole thing work
manager | i'm so tired of this job hunt
graph/whatWentWrong | what should I improve based on my rejections?
graph/whatWentWrong | why do I keep getting rejected?
graph/whatWentWrong | where am I going wrong?
graph/whatWentWrong | what can I do better after all these rejections?
graph/whatWentWrong | what should I learn from my rejections?
graph/whatWentWrong | is there a pattern in my rejections
graph/whatWentWrong | why does nobody hire me
graph/whatWentWrong | how can i get fewer rejections
graph/whatWentWrong | what do all my no's have in common
graph/whatWentWrong | what was the problem this week?
graph/whatWentWrong | what went wrong with my applications last week?
graph/whatWentWrong | Was war diese Woche das Problem?
graph/whatWentWrong | Woran lag es diesen Monat?
graph/whatWentWrong | Analysiere meine Absagen der letzten Woche
graph/rejectionsByIndustry | which industries reject me most
graph/rejectionsByIndustry | am i getting more nos in fintech than in health?
graph/whereToFocus | where should I focus my search
graph/whereToFocus | so which industry and positions i can be more focus on
graph/whereToFocus | which positions i should be more focused on?
graph/whereToFocus | what is the strongest match for me industry wise?
graph/whereToFocus | which sector suits my background best?
graph/whereToFocus | which kind of roles am I actually getting traction in?
graph/whatToLearnNext | what should i learn next
graph/whatToLearnNext | what skills would help me most right now
graph/everythingForCompany | show me everything connected to Siemens
graph/everythingForCompany | what do you know about my history with SAP
graph/alreadyApplied | did I already apply to this one?
graph/alreadyApplied | have i applied there before
jobScout:top_matches | what are my best matches
jobScout:top_matches | any good jobs for me today?
jobScout:top_matches | which positions suit me best
jobScout:top_matches | anything new worth applying to?
jobScout:top_matches | what's the best role in my list
jobScout:top_matches | find me something that fits my profile
jobScout:top_matches | what should i apply to first
jobScout:cv_tips | make my cv fit this job
jobScout:cv_tips | how do i tweak my cv for the Zalando role
jobScout:cv_tips | what's missing on my cv for Siemens?
jobScout:cv_tips | is my cv strong enough
jobScout:cv_tips | cv feels weak, help
jobScout | only show remote jobs
jobScout | can you look into what Zalando does before I apply
jobScout | compare these two jobs for me
tracker | ugh another no from Siemens
tracker | SAP turned me down
tracker | zalando said no
tracker | I got the job at SAP!!
tracker | they offered me the position at Zalando
tracker | just sent my application to Siemens
tracker | applied to SAP yesterday
tracker | i pulled out of the Zalando process
tracker | how are things looking with SAP?
tracker | where do i stand with everything
tracker | show me where I'm still in the running
tracker | my interview with Siemens moved to friday 3pm
tracker | interview at SAP is next tuesday at 10
tracker:archive | hide the Zalando one, I'm done with it
tracker:unarchive | bring back the Siemens application
tracker | which cv did I send to SAP
tracker:add_document | attach my certificate to the Siemens application
tracker:check_duplicate | is this job a repost? feels like I've seen it
tracker | did i hear back from anyone?
tracker | any news?
tracker | what's the status of my applications
followUp:stale | who haven't I heard back from?
followUp:stale | which applications have gone quiet
followUp:stale | nobody replied yet, what now
followUp:stale | should i nudge anyone this week
followUp:plan_for_company | is it too early to chase Siemens?
followUp:plan_for_company | when should I ping SAP again
followUp:plan_for_company | Zalando still hasn't gotten back to me
followUp:stale | remind me who I need to follow up with
followUp:stale | anything I should be chasing?
followUp | it's been 2 weeks since I applied to SAP
interviewCoach | prep me for tomorrow
interviewCoach | i've got an interview at SAP on friday, help me get ready
interviewCoach | what questions will Siemens ask me
interviewCoach | how do i prepare for the Zalando interview
interviewCoach:patterns | how did my interviews go so far
interviewCoach:patterns | what keeps going wrong in my interviews
interviewCoach:from_application | why was i rejected by Siemens
interviewCoach:from_application | what went wrong with the SAP one
interviewCoach:analyze_notes | I blanked on the system design question and rambled a lot, next time I should structure my answer first and ask clarifying questions before diving into details, it went badly overall and I felt nervous the whole round
interviewCoach:from_application | coach me on that last rejection
interviewCoach | be honest, how did I do in the Siemens interview
writer:cover_letter | write a cover letter for the SAP role
writer:cover_letter | can you whip up a motivation letter for Zalando
writer:recruiter_reply | draft a reply to this recruiter
writer:recruiter_reply | help me answer the recruiter, she asked about salary
writer:follow_up_email | write a quick nudge email to Siemens
writer:follow_up_email | i need a polite follow-up mail for SAP
writer:application_answer | how should I answer 'why do you want to work here'
writer:application_answer | draft my answer for the 'tell us about a challenge' question
writer:recruiter_reply | say no thanks to the recruiter nicely
writer | can you put together something to send to Zalando
writer:recruiter_reply | reply to her saying I'm available thursday
learningCoach | what should I study
learningCoach | any courses that would help me?
learningCoach | recommend some tutorials for my gaps
learningCoach | how do I get better at SQL
learningCoach | i want to level up before the next round
learningCoach | what can i read or watch to prepare for system design
learningCoach | got any resources for my weak spots
learningCoach | what should I work on
learningCoach | what should I learn from last week?
learningCoach | tips for this month
learningCoach | Welche Skills fehlen mir?
optimizer:evaluate | is this cover letter any good: Dear team, I am excited to apply because I love data and I am a fast learner.
optimizer:evaluate | rate my answer please
optimizer:evaluate | does this email sound ok?
optimizer:evaluate | give me feedback on my motivation letter
optimizer:evaluate | can you polish this reply before i send it
optimizer:progress | am i getting better at writing these?
optimizer:progress | how have my writing scores changed
optimizer:progress | what do I keep getting wrong in my letters
tracker | was hat sich bei meinen Bewerbungen getan?
tracker | Siemens hat mir abgesagt
tracker | ich habe mich bei SAP beworben
followUp | bei wem sollte ich mal nachhaken?
writer:cover_letter | schreib mir ein Anschreiben für Zalando
interviewCoach | hilf mir bei der Vorbereitung auf das Gespräch morgen
jobScout:top_matches | welche Jobs passen am besten zu mir?
graph/whatToLearnNext | was soll ich als nächstes lernen?
graph/whatWentWrong | warum bekomme ich ständig Absagen?
graph/whatWentWrong | was sollte ich nach meinen Absagen verbessern?
manager | Danke dir!
learningCoach | gibt es Kurse, die mir helfen würden?
learningCoach:search_online | search online for dbt
learningCoach:search_online | find courses for SQL window functions
jobScout:legacy | Find me some product analyst openings around Berlin
jobScout:cv_tips | Can you tell me what to tweak on my CV for this role?
tracker | I sent my application to Bosch this morning
interviewCoach:legacy | I have a second round with N26 next Tuesday. Help me prep
interviewCoach:patterns | Did I come across clearly in my last interview?
optimizer:evaluate | This sounds stiff. Make it more like me
graph/rejectionsByIndustry | Which sector has rejected me the most?
tracker | Show me the applications I still have in progress
tracker | Zalando just emailed to say they went with someone else
jobScout:top_matches | Anything remote in climate tech that fits my background?
interviewCoach:legacy | Ich habe morgen ein Vorstellungsgespräch bei Bosch, kannst du mich vorbereiten?
jobScout:legacy | Show me entry-level UX researcher jobs in Munich
jobScout:legacy | Could you look for part-time roles at green energy startups?
jobScout:cv_tips | What should I emphasize on my CV for the Celonis position?
tracker | I submitted an application to HelloFresh this afternoon
tracker | Miro passed on me today after the phone screen
tracker | Which applications are waiting on a response from them?
interviewCoach:legacy | I made it to the onsite at SAP. Help me practice for it
graph/whatWentWrong | Across my unsuccessful applications, what keeps repeating?
graph/rejectionsByIndustry | Compare my rejection rates in retail versus SaaS
graph/whatToLearnNext | What skill gap is most likely holding back my search?
graph/everythingForCompany | Give me the full history of my conversations with Celonis
graph/alreadyApplied | This HelloFresh vacancy looks familiar. Have I sent an application already?
learningCoach | Recommend a practical resource for practicing product case interviews
manager:daily_plan | Help me choose the three most useful job-search tasks for today
interviewCoach:from_application | Why did SAP reject me?
optimizer:progress | What should I improve in my cover letters?
`.trim();

export const NL_CORPUS: CorpusCase[] = APPENDIX_A.split("\n")
  .map(parseCorpusLine)
  .filter((c): c is CorpusCase => Boolean(c));

export const NL_COMPANIES = ["Siemens", "SAP", "Zalando", "Celonis", "HelloFresh", "Miro", "Bosch", "N26"];

/** Ambiguous phrases (Appendix): must clarify with 2–3 chips, or state an assumption — never silence/repeat. */
export const NL_AMBIGUOUS: string[] = [
  "help",
  "Siemens",
  "what should I do today",
  "what's next",
  "improve it",
  "is it good?",
  "do the thing",
  "tomorrow",
  "I'm stuck",
  "can you check it",
];

export interface FollowUpCase {
  name: string;
  /** Previous agent/intent for focus seeding. */
  prevAgent: string;
  prevIntent: string;
  phrase: string;
  /** What resolution must include (agent and/or note fragment). */
  expectAgent?: string;
  expectIntent?: string;
  expectNote?: string;
}

/** Appendix follow-ups (Phase 3/9). Never reused as registry examples. */
export const NL_FOLLOWUPS: FollowUpCase[] = [
  { name: "ordinal second", prevAgent: "jobScout", prevIntent: "top_matches", phrase: "and the second one?", expectNote: "resolved from context" },
  { name: "cv tips that one", prevAgent: "jobScout", prevIntent: "top_matches", phrase: "make my cv fit that one", expectAgent: "jobScout", expectIntent: "cv_tips" },
  { name: "interview when", prevAgent: "tracker", prevIntent: "legacy", phrase: "and when is the interview?", expectAgent: "tracker" },
  { name: "period last week", prevAgent: "tracker", prevIntent: "legacy", phrase: "what about last week?", expectNote: "last week" },
  { name: "yes do it", prevAgent: "followUp", prevIntent: "stale", phrase: "yes do it", expectAgent: "writer" },
  { name: "draft first", prevAgent: "followUp", prevIntent: "stale", phrase: "draft it for the first one", expectAgent: "followUp" },
  { name: "make shorter", prevAgent: "writer", prevIntent: "cover_letter", phrase: "make it shorter", expectAgent: "writer" },
  { name: "more casual", prevAgent: "writer", prevIntent: "cover_letter", phrase: "more casual please", expectAgent: "writer" },
  { name: "fintech filter", prevAgent: "manager", prevIntent: "general", phrase: "and what about fintech?", expectNote: "resolved from context" },
  { name: "which ones", prevAgent: "manager", prevIntent: "general", phrase: "which ones?", expectNote: "resolved from context" },
  { name: "coach SAP", prevAgent: "interviewCoach", prevIntent: "from_application", phrase: "and for the SAP one?", expectAgent: "interviewCoach" },
  { name: "learning video", prevAgent: "learningCoach", prevIntent: "recommend", phrase: "anything shorter, like a video?", expectAgent: "learningCoach" },
  { name: "rewrite then", prevAgent: "optimizer", prevIntent: "evaluate", phrase: "ok rewrite it then", expectNote: "resolved from context" },
  { name: "watch instead", prevAgent: "learningCoach", prevIntent: "recommend", phrase: "Something I can watch instead?", expectAgent: "learningCoach", expectIntent: "recommend", expectNote: "format" },
  { name: "yep send version", prevAgent: "writer", prevIntent: "cover_letter", phrase: "Yep, send that version", expectAgent: "writer", expectNote: "accepted offer" },
  { name: "their interview process", prevAgent: "manager", prevIntent: "general", phrase: "What about their interview process?", expectAgent: "interviewCoach", expectNote: "interview" },
  { name: "cv this role", prevAgent: "jobScout", prevIntent: "top_matches", phrase: "Can you tell me what to tweak on my CV for this role?", expectAgent: "jobScout", expectIntent: "cv_tips" },
  { name: "miro stages", prevAgent: "manager", prevIntent: "general", phrase: "How many stages do they usually have?", expectAgent: "interviewCoach", expectNote: "interview" },
];

/** Lightweight tag inference for report tables (corpus phrases are never registry seeds). */
export function inferCorpusTags(phrase: string): CorpusTag[] {
  const tags: CorpusTag[] = [];
  if (/[äöüß]|^\s*(warum|was |welche|hilf|schreib|bei wem|ich habe|gibt es|danke)/i.test(phrase)) tags.push("de");
  if (phrase.length > 140 && /\bi (blanked|struggled|rambled)\b/i.test(phrase)) tags.push("notes");
  if (/\b(ugh|yo |!!|feels weak)\b/i.test(phrase)) tags.push("colloquial");
  if (/\b(anything|what about|should i|how do i)\b/i.test(phrase)) tags.push("indirect");
  if (tags.length === 0) tags.push("casual");
  return tags;
}
