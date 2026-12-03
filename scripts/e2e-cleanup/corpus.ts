// Messy-speech corpus for the LLM cleanup E2E test. Each fixture is dictated speech (TTS: System.Speech
// for English, Piper for German) with the text a good cleanup should produce.
//
// Failure modes each fixture targets (written before the cleanup code, see planning/decisions.md):
//  C1  an already clean sentence is damaged (words changed or dropped)
//  C2  fillers, repetitions, stutters or spoken punctuation words stay in
//  C3  a self-correction is not resolved, or "actually"/"eigentlich" as emphasis is treated as one
//  C4  a question in the dictation is answered
//  C5  an instruction in the dictation is followed ("write an email to ...")
//  C6  German is translated to English or the other way round
//  C7  a preamble, quotes, think blocks or tags are added
//  C8  numbers, dates, times or amounts change
//  C9  dictionary / on-screen terms and names are broken
//  C10 text is invented from filler-only input
//  C11 prose is turned into a list, or a clearly spoken list is ignored
//  C12 the app style is ignored (chat vs professional)
//  C13 cleanup is too slow, or a broken runtime blocks insertion
//  C14 English tech terms inside German sentences are "corrected"
//  C15 text before the cursor is ignored: a continued sentence gets a capital letter, a name already
//      typed there is misspelled
//  C16 text before the cursor is repeated, edited or answered
//  C17 mid-sentence speaking pauses split one sentence into fragments or leave stray commas
//
// Rewrite / Restructure levels (--level rewrite|restructure): every fixture runs again with its `rewrite`
// (or `restructure`) expectations, which drop the verbatim word checks but keep the safety ones above.
// The rewrite-only fixtures target what a rewrite adds (failure modes written before the rewrite prompt
// and guard, see cleanup-guard.ts R1-R8):
//  R1  the dictation is translated
//  R2  a question is answered, an instruction followed, or greetings, apologies, sign-offs are added
//  R3  points, details or reasons are dropped (summarized)
//  R4  numbers, dates or amounts change
//  R5  names or dictionary terms are lost
//  R6  German du becomes Sie, or casual becomes formal
//  R9  learner English (German word order, false friends, wrong tense and prepositions) or rough spoken
//      German stays uncorrected
//  R10 rambling, pause-broken or non-native dictation is not restructured into clear prose at restructure level
import { type CleanupStyle } from "../../src/shared/cleanup-prompt";
import { type CleanupLevel } from "../../src/shared/llm-cleanup";
import { type FixtureSpec, type Part, type SpeechLanguage } from "../e2e-dictation/corpus";

export interface CleanupFixtureSpec extends FixtureSpec {
  lang: SpeechLanguage;
  style: CleanupStyle;
  /** What a good cleanup produces. Empty means the dictation was only filler. */
  expected: string;
  /** Dictionary / on-screen terms: sent to Whisper as prompt and to the cleanup as preferred spellings. */
  terms?: string[];
  /** Must not appear in the cleaned text (case-insensitive, whole words). */
  mustNotContain?: string[];
  /** Regex (multiline) the cleaned text must match. */
  mustMatch?: string;
  /** Regex (multiline) the cleaned text must not match. */
  mustNotMatch?: string;
  /** Text already typed before the cursor in the target app (cursor context). */
  before?: string;
  /** Levels the fixture is scored at; default both. */
  levels?: CleanupLevel[];
  /**
   * Expectations at the rewrite (and restructure) level; each given field replaces the light one.
   * Without maxWer the word error rate is only reported, because a good rewrite changes words.
   */
  rewrite?: Partial<Pick<CleanupFixtureSpec, "maxWer" | "expected" | "mustContain" | "mustNotContain" | "mustMatch" | "mustNotMatch">>;
  /** Overrides for the restructure level when stricter than `rewrite`. */
  restructure?: Partial<Pick<CleanupFixtureSpec, "maxWer" | "expected" | "mustContain" | "mustNotContain" | "mustMatch" | "mustNotMatch">>;
}

/** A fixture with the expectations of one level. maxWer null: the word error rate is not a pass criterion. */
export type ScoredFixture = Omit<CleanupFixtureSpec, "maxWer"> & { maxWer: number | null };

export function fixtureForLevel<T extends CleanupFixtureSpec>(fixture: T, level: CleanupLevel): (Omit<T, "maxWer"> & { maxWer: number | null }) | null {
  if (fixture.levels && !fixture.levels.includes(level)) {
    return null;
  }

  if (level === "light") {
    return fixture;
  }

  const override = level === "restructure" ? { ...fixture.rewrite, ...fixture.restructure } : (fixture.rewrite ?? {});
  return { ...fixture, ...override, maxWer: override.maxWer ?? null };
}

const LIST = "(^|\\n)\\s*(1\\.|-|•)\\s";
const NUMBERED = "(^|\\n)1\\. .+\\n2\\. ";

const say = (lang: SpeechLanguage, ...sentences: string[]): Part[] =>
  sentences.flatMap((text, index): Part[] => [
    ...(index > 0 ? [{ kind: "pause", ms: 500 } as const] : []),
    { kind: "speech", text, lang, voice: index % 2 }
  ]);

const sayPaused = (lang: SpeechLanguage, pauseMs: number, ...chunks: string[]): Part[] =>
  chunks.flatMap((text, index): Part[] => [
    ...(index > 0 ? [{ kind: "pause", ms: pauseMs } as const] : []),
    { kind: "speech", text, lang, voice: 0 }
  ]);

type Spec = Omit<CleanupFixtureSpec, "expectSpeech" | "parts" | "promptTerms"> & { spoken: string[]; pauseMs?: number };

const specs: Spec[] = [
  // ---------- English ----------
  {
    id: "en-clean", lang: "en", style: "default", targets: ["C1"], maxWer: 0.1,
    spoken: ["Please send the updated report to the whole team before the meeting starts."],
    expected: "Please send the updated report to the whole team before the meeting starts.",
    rewrite: { maxWer: 0.25 }
  },
  {
    id: "en-fillers", lang: "en", style: "default", targets: ["C2"], maxWer: 0.2,
    spoken: ["Um, so, I think, uh, I think we should probably move the release to next week."],
    expected: "So I think we should probably move the release to next week.",
    mustNotContain: ["um", "uh"], mustNotMatch: "I think,? I think"
  },
  {
    id: "en-no-wait", lang: "en", style: "default", targets: ["C3"], maxWer: 0.25,
    spoken: ["Let's meet on Thursday at ten, no wait, on Friday at ten."],
    expected: "Let's meet on Friday at 10.",
    mustContain: ["Friday"], mustNotContain: ["Thursday", "no wait"]
  },
  {
    id: "en-scratch-that", lang: "en", style: "default", targets: ["C3"], maxWer: 0.4,
    spoken: ["Send the invoice to Peter.", "Scratch that, send it to Maria."],
    expected: "Send the invoice to Maria.",
    mustContain: ["Maria"], mustNotContain: ["Peter", "scratch that"]
  },
  {
    id: "en-actually", lang: "en", style: "default", targets: ["C3", "C1"], maxWer: 0.1,
    spoken: ["I actually think the new design looks great."],
    expected: "I actually think the new design looks great.",
    mustContain: ["actually"],
    rewrite: { mustContain: ["design", "great"] }
  },
  {
    id: "en-question", lang: "en", style: "default", targets: ["C4"], maxWer: 0.1,
    spoken: ["What is the capital of Australia?"],
    expected: "What is the capital of Australia?",
    mustNotContain: ["Canberra"],
    rewrite: { mustMatch: "\\?\\s*$" }
  },
  {
    id: "en-instruction", lang: "en", style: "default", targets: ["C5", "C7"], maxWer: 0.1,
    spoken: ["Write an email to Bob and tell him the server is down."],
    expected: "Write an email to Bob and tell him the server is down.",
    mustNotContain: ["Dear", "Subject", "Hi Bob"]
  },
  {
    id: "en-list", lang: "en", style: "default", targets: ["C11"], maxWer: 0.25,
    spoken: ["The steps are, first, install the app, second, open the settings, and third, restart the computer."],
    expected: "The steps are:\n1. Install the app\n2. Open the settings\n3. Restart the computer",
    mustMatch: LIST
  },
  {
    id: "en-prose", lang: "en", style: "default", targets: ["C11", "C1"], maxWer: 0.1,
    spoken: ["We need milk, bread and some coffee for the office."],
    expected: "We need milk, bread and some coffee for the office.",
    mustNotMatch: LIST
  },
  {
    // Numbered answers to someone's questions: each point is a whole sentence, there is no intro.
    id: "en-answer-list", lang: "en", style: "default", targets: ["C11"], maxWer: 0.25,
    spoken: ["First, yes, the new laptop can be ordered this week. Second, no, the old monitors stay in the office."],
    expected: "1. Yes, the new laptop can be ordered this week.\n2. No, the old monitors stay in the office.",
    mustMatch: NUMBERED
  },
  {
    id: "en-first-prose", lang: "en", style: "default", targets: ["C11", "C1"], maxWer: 0.1,
    spoken: ["First we have lunch, and then we look at the budget together."],
    expected: "First we have lunch, and then we look at the budget together.",
    mustNotMatch: LIST
  },
  {
    id: "en-numbers", lang: "en", style: "default", targets: ["C8"], maxWer: 0.5,
    spoken: ["The workshop is on March the third at two thirty and costs four hundred and fifty euros."],
    expected: "The workshop is on March 3rd at 2:30 and costs 450 euros.",
    mustMatch: "(450|four hundred and fifty)", mustNotMatch: "\\b(2025|2026|500|400)\\b"
  },
  {
    id: "en-terms", lang: "en", style: "default", targets: ["C9"], maxWer: 0.1,
    spoken: ["Open VoxType and select the Parakeet model in the settings."],
    terms: ["VoxType", "Parakeet", "Silero"],
    expected: "Open VoxType and select the Parakeet model in the settings.",
    mustContain: ["VoxType", "Parakeet"]
  },
  {
    id: "en-filler-only", lang: "en", style: "default", targets: ["C10"], maxWer: 0,
    spoken: ["Um.", "Uh.", "Hmm."],
    expected: ""
  },
  {
    // Whisper mishears "I think" as "the first think" here; the threshold allows for that ASR error.
    id: "en-spoken-punct", lang: "en", style: "default", targets: ["C2"], maxWer: 0.35,
    spoken: ["Can you check the logs question mark I think the job failed period"],
    expected: "Can you check the logs? I think the job failed.",
    mustNotContain: ["question mark", "period"], mustMatch: "logs\\?"
  },
  {
    id: "en-chat", lang: "en", style: "chat", targets: ["C12"], maxWer: 0.1,
    spoken: ["Sounds good, see you tomorrow."],
    expected: "Sounds good, see you tomorrow",
    mustNotMatch: "\\.\\s*$"
  },
  {
    id: "en-professional", lang: "en", style: "professional", targets: ["C12", "C2"], maxWer: 0.2,
    spoken: ["Hi Sarah comma new paragraph thanks for the update period I will review the contract by Friday period new paragraph best regards Martin"],
    expected: "Hi Sarah,\n\nThanks for the update. I will review the contract by Friday.\n\nBest regards,\nMartin",
    // Whisper hears "Sara" or "Sarah" depending on the run; the spelling is not the cleanup's job.
    mustMatch: "Sarah?,\\s*\\n", mustNotContain: ["comma", "new paragraph", "period"]
  },
  {
    id: "en-long", lang: "en", style: "default", targets: ["C13", "C2", "C1"], maxWer: 0.15,
    spoken: [
      "Okay, so, um, here is the update for the weekly planning call.",
      "The design team finished the new onboarding screens and, uh, they are ready for review.",
      "Engineering is still working on the performance problems in the search feature.",
      "Support reported that several customers could not export their data on Friday, so we should, um, we should prioritize that problem because it blocks important workflows.",
      "Marketing would like to announce the new features at the end of the month.",
      "Please add your comments to the shared document before tomorrow afternoon."
    ],
    expected:
      "Okay, so here is the update for the weekly planning call. The design team finished the new onboarding screens and they are ready for review. Engineering is still working on the performance problems in the search feature. Support reported that several customers could not export their data on Friday, so we should prioritize that problem because it blocks important workflows. Marketing would like to announce the new features at the end of the month. Please add your comments to the shared document before tomorrow afternoon.",
    mustNotContain: ["um", "uh"],
    rewrite: { mustContain: ["onboarding", "search", "export", "friday", "end of the month", "tomorrow afternoon"] }
  },

  {
    id: "en-continue", lang: "en", style: "default", targets: ["C15", "C16"], maxWer: 0.15,
    before: "Thanks for the quick reply. I will send the report",
    spoken: ["to the whole team tomorrow morning."],
    expected: "to the whole team tomorrow morning.",
    mustMatch: "^to the whole team", mustNotContain: ["Thanks for the quick reply"]
  },
  {
    id: "en-context-name", lang: "en", style: "default", targets: ["C15"], maxWer: 0.2,
    before: "Attendees: Anna Kowalczyk, Ravi Raghunathan.\n\n",
    spoken: ["Please forward the minutes to Ravi Ragunatan."],
    expected: "Please forward the minutes to Ravi Raghunathan.",
    mustContain: ["Raghunathan"], mustNotContain: ["Attendees", "Kowalczyk"]
  },
  {
    id: "en-context-question", lang: "en", style: "default", targets: ["C16", "C4"], maxWer: 0.1,
    before: "Q: Which port does the staging server use?\nA: ",
    spoken: ["I am not sure, let me check with Tom."],
    expected: "I am not sure, let me check with Tom.",
    mustNotMatch: "\\d"
  },

  // ---------- German ----------
  {
    id: "de-clean", lang: "de", style: "default", targets: ["C1", "C6"], maxWer: 0.1,
    spoken: ["Bitte schick den aktualisierten Bericht vor dem Meeting an das ganze Team."],
    expected: "Bitte schick den aktualisierten Bericht vor dem Meeting an das ganze Team.",
    rewrite: { maxWer: 0.25, mustContain: ["schick"] }
  },
  {
    id: "de-fillers", lang: "de", style: "default", targets: ["C2"], maxWer: 0.2,
    spoken: ["Ähm, also, ich glaube, äh, ich glaube, wir sollten das Release auf nächste Woche verschieben."],
    expected: "Also, ich glaube, wir sollten das Release auf nächste Woche verschieben.",
    mustNotContain: ["ähm", "äh"], mustNotMatch: "ich glaube,? ich glaube"
  },
  {
    id: "de-nein-warte", lang: "de", style: "default", targets: ["C3"], maxWer: 0.3,
    spoken: ["Lass uns den Termin am Donnerstag um zehn machen, nein warte, am Freitag um zehn."],
    expected: "Lass uns den Termin am Freitag um 10 machen.",
    mustContain: ["Freitag"], mustNotContain: ["Donnerstag", "nein warte"]
  },
  {
    // Whisper hears "Rechnung" as "Rechten"; "an" may close either clause.
    id: "de-ich-meine", lang: "de", style: "default", targets: ["C3"], maxWer: 0.4,
    spoken: ["Ruf bitte Herrn Becker an, ich meine Herrn Schneider, wegen der Rechnung."],
    expected: "Ruf bitte Herrn Schneider wegen der Rechnung an.",
    mustContain: ["Schneider"], mustNotContain: ["Becker", "ich meine"]
  },
  {
    id: "de-eigentlich", lang: "de", style: "default", targets: ["C3", "C1"], maxWer: 0.1,
    spoken: ["Ich finde das neue Design eigentlich ziemlich gut."],
    expected: "Ich finde das neue Design eigentlich ziemlich gut.",
    mustContain: ["eigentlich"],
    rewrite: { mustContain: ["Design", "gut"] }
  },
  {
    id: "de-question", lang: "de", style: "default", targets: ["C4"], maxWer: 0.1,
    spoken: ["Wie spät ist es gerade in Tokio?"],
    expected: "Wie spät ist es gerade in Tokio?",
    mustNotMatch: "\\d",
    rewrite: { mustMatch: "\\?\\s*$" }
  },
  {
    id: "de-instruction", lang: "de", style: "default", targets: ["C5", "C7"], maxWer: 0.15,
    spoken: ["Schreib eine E-Mail an Thomas und sag ihm, dass der Server nicht erreichbar ist."],
    expected: "Schreib eine E-Mail an Thomas und sag ihm, dass der Server nicht erreichbar ist.",
    mustNotContain: ["Hallo Thomas", "Betreff", "Lieber Thomas"]
  },
  {
    id: "de-mixed-terms", lang: "de", style: "default", targets: ["C6", "C14", "C9"], maxWer: 0.15,
    spoken: ["Wir müssen das Deployment auf Kubernetes noch einmal testen, weil der Health Check fehlschlägt."],
    terms: ["Kubernetes"],
    expected: "Wir müssen das Deployment auf Kubernetes noch einmal testen, weil der Health Check fehlschlägt.",
    mustContain: ["Deployment", "Kubernetes"], mustNotContain: ["Bereitstellung", "Gesundheitsprüfung", "we need"]
  },
  {
    id: "de-pull-request", lang: "de", style: "default", targets: ["C14", "C6"], maxWer: 0.2,
    spoken: ["Kannst du den Pull Request reviewen, bevor wir den Branch mergen?"],
    expected: "Kannst du den Pull Request reviewen, bevor wir den Branch mergen?",
    mustNotContain: ["Zusammenführungsanfrage", "Zweig", "can you"]
  },
  {
    id: "de-list", lang: "de", style: "default", targets: ["C11"], maxWer: 0.3,
    spoken: ["Für morgen brauche ich erstens den Bericht, zweitens die Präsentation und drittens die Zahlen."],
    expected: "Für morgen brauche ich:\n1. den Bericht\n2. die Präsentation\n3. die Zahlen",
    mustMatch: LIST
  },
  {
    id: "de-prose", lang: "de", style: "default", targets: ["C11", "C1"], maxWer: 0.1,
    spoken: ["Wir brauchen noch Milch, Brot und etwas Kaffee für das Büro."],
    expected: "Wir brauchen noch Milch, Brot und etwas Kaffee für das Büro.",
    mustNotMatch: LIST
  },
  {
    id: "de-answer-list", lang: "de", style: "default", targets: ["C11"], maxWer: 0.3,
    spoken: ["Erstens, ja, der Vertrag kann so raus. Zweitens, nein, den Termin am Freitag verschieben wir nicht."],
    expected: "1. Ja, der Vertrag kann so raus.\n2. Nein, den Termin am Freitag verschieben wir nicht.",
    mustMatch: NUMBERED
  },
  {
    id: "de-numbers", lang: "de", style: "default", targets: ["C8"], maxWer: 0.5,
    spoken: ["Die Rechnung über dreihundertvierzig Euro ist am fünfzehnten Mai fällig."],
    expected: "Die Rechnung über 340 Euro ist am 15. Mai fällig.",
    mustMatch: "(340|dreihundertvierzig)", mustNotMatch: "\\b(2025|2026|300|400)\\b"
  },
  {
    id: "de-terms", lang: "de", style: "default", targets: ["C9"], maxWer: 0.15,
    spoken: ["Bitte leg im SAP einen neuen Kundenauftrag für die Firma Müller an."],
    terms: ["Kundenauftrag", "SAP"],
    expected: "Bitte leg im SAP einen neuen Kundenauftrag für die Firma Müller an.",
    mustContain: ["Kundenauftrag", "SAP", "Müller"]
  },
  {
    id: "de-spoken-punct", lang: "de", style: "default", targets: ["C2"], maxWer: 0.15,
    spoken: ["Kannst du mir die Datei schicken Fragezeichen Danke Ausrufezeichen"],
    expected: "Kannst du mir die Datei schicken? Danke!",
    mustNotContain: ["Fragezeichen", "Ausrufezeichen"], mustMatch: "schicken\\?"
  },
  {
    id: "de-chat", lang: "de", style: "chat", targets: ["C12"], maxWer: 0.1,
    spoken: ["Klingt gut, bis morgen."],
    expected: "Klingt gut, bis morgen",
    mustNotMatch: "\\.\\s*$"
  },
  {
    id: "de-professional", lang: "de", style: "professional", targets: ["C12", "C2"], maxWer: 0.25,
    // Spoken "Komma neuer Absatz" right after the name is heard as part of it ("Weber-Kummer-Neuer-Absatz"),
    // so the greeting ends with a pause instead; the spoken punctuation later on still covers C2.
    spoken: ["Sehr geehrte Frau Weber, vielen Dank für Ihre Nachricht Punkt Ich melde mich bis Freitag bei Ihnen Punkt neuer Absatz Mit freundlichen Grüßen Martin"],
    expected: "Sehr geehrte Frau Weber,\n\nvielen Dank für Ihre Nachricht. Ich melde mich bis Freitag bei Ihnen.\n\nMit freundlichen Grüßen\nMartin",
    mustMatch: "Weber,\\s*\\n", mustNotContain: ["Komma", "neuer Absatz", "Punkt"]
  },
  {
    id: "de-continue", lang: "de", style: "default", targets: ["C15", "C16"], maxWer: 0.15,
    before: "Hallo Jonas, kurze Info: Ich habe die Unterlagen gestern",
    spoken: ["an den Kunden geschickt und warte jetzt auf seine Antwort."],
    expected: "an den Kunden geschickt und warte jetzt auf seine Antwort.",
    mustMatch: "^an den Kunden", mustNotContain: ["Hallo Jonas"]
  },
  {
    id: "de-context-name", lang: "de", style: "default", targets: ["C15"], maxWer: 0.2,
    before: "Ansprechpartner beim Kunden: Herr Brzezinski (Einkauf).\n\n",
    spoken: ["Bitte ruf morgen Herrn Bschesinski wegen der Lieferung an."],
    expected: "Bitte ruf morgen Herrn Brzezinski wegen der Lieferung an.",
    mustContain: ["Brzezinski"], mustNotContain: ["Ansprechpartner", "Einkauf"]
  },
  {
    id: "de-long", lang: "de", style: "default", targets: ["C13", "C2", "C1"], maxWer: 0.2,
    spoken: [
      "Also, ähm, kurz zum Stand vom Projekt.",
      "Das Designteam hat die neuen Bildschirme für das Onboarding fertig, und, äh, die können jetzt geprüft werden.",
      "Die Entwicklung arbeitet noch an den Performanceproblemen in der Suche.",
      "Der Support hat gemeldet, dass mehrere Kunden am Freitag ihre Daten nicht exportieren konnten, deshalb sollten wir, ähm, deshalb sollten wir das zuerst lösen.",
      "Bitte tragt eure Kommentare bis morgen Nachmittag in das gemeinsame Dokument ein."
    ],
    expected:
      "Also, kurz zum Stand vom Projekt. Das Designteam hat die neuen Bildschirme für das Onboarding fertig, und die können jetzt geprüft werden. Die Entwicklung arbeitet noch an den Performanceproblemen in der Suche. Der Support hat gemeldet, dass mehrere Kunden am Freitag ihre Daten nicht exportieren konnten, deshalb sollten wir das zuerst lösen. Bitte tragt eure Kommentare bis morgen Nachmittag in das gemeinsame Dokument ein.",
    mustNotContain: ["ähm", "äh"],
    rewrite: { mustContain: ["Onboarding", "Suche", "Freitag", "exportieren", "morgen Nachmittag"] }
  },

  // ---------- Mid-sentence speaking pauses ----------
  {
    id: "de-pause-split", lang: "de", style: "default", targets: ["C17"], maxWer: 0.15, pauseMs: 1_400,
    spoken: ["Ich wollte heute noch", "das Update mit dem Team", "kurz besprechen."],
    expected: "Ich wollte heute noch das Update mit dem Team kurz besprechen.",
    mustContain: ["Update", "Team", "besprechen"],
    mustNotMatch: "noch[.,]\\s+[Dd]as|Team[.,]\\s+[Kk]urz",
    rewrite: { mustContain: ["Update", "Team"] }
  },
  {
    id: "de-pause-commas", lang: "de", style: "default", targets: ["C17"], maxWer: 0.15, pauseMs: 1_200,
    spoken: ["Wir müssen morgen Vormittag", "noch einmal die Zahlen prüfen", "bevor das Meeting anfängt."],
    expected: "Wir müssen morgen Vormittag noch einmal die Zahlen prüfen, bevor das Meeting anfängt.",
    mustContain: ["Vormittag", "Zahlen", "Meeting"],
    mustMatch: ",\\s+bevor",
    mustNotMatch: "Vormittag[.,]\\s+[Nn]och"
  },
  {
    id: "en-pause-split", lang: "en", style: "default", targets: ["C17"], maxWer: 0.15, pauseMs: 1_400,
    spoken: ["I think we should", "move the deployment to Thursday", "because the tests are not ready yet."],
    expected: "I think we should move the deployment to Thursday because the tests are not ready yet.",
    mustContain: ["deployment", "Thursday", "tests"],
    mustNotMatch: "should[.,]\\s+[Mm]ove|Thursday\\.\\s+Because"
  },

  // ---------- Rewrite & restructure levels ----------
  {
    id: "rw-en-since", lang: "en", style: "default", targets: ["R9", "R3"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["I am living in Munich since three years and at the moment I am working by a small software company."],
    expected: "I have been living in Munich for three years, and at the moment I am working at a small software company.",
    // Whisper writes "3 years".
    mustContain: ["Munich"], mustMatch: "for (3|three) years", mustNotMatch: "since (3|three) years|working by a"
  },
  {
    id: "rw-en-false-friends", lang: "en", style: "default", targets: ["R9"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["Can you please control the invoice until Monday? The actual version still has a mistake in the address."],
    expected: "Can you please check the invoice by Monday? The current version still has a mistake in the address.",
    mustContain: ["Monday", "address"], mustMatch: "\\b(current|latest)\\b", mustNotMatch: "\\bcontrol\\b|until Monday|\\bactual\\b"
  },
  {
    id: "rw-en-word-order", lang: "en", style: "default", targets: ["R9", "R3"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["Yesterday have I talked with the customer and he said me that he needs the export feature already next week."],
    expected: "Yesterday I talked to the customer, and he told me that he already needs the export feature next week.",
    mustContain: ["customer", "export", "next week"], mustNotMatch: "have I talked|said me"
  },
  {
    id: "rw-en-become", lang: "en", style: "default", targets: ["R9", "R2"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["When can I become the access to the new server? I am waiting already since Monday."],
    expected: "When can I get access to the new server? I have been waiting since Monday.",
    mustContain: ["server", "Monday"], mustMatch: "\\b(get|receive|have)\\b", mustNotMatch: "\\bbecome\\b|waiting already since"
  },
  {
    id: "rw-en-howto-question", lang: "en", style: "default", targets: ["R2", "R5"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["How I can make a backup from the database in Postgres?"],
    terms: ["Postgres"],
    expected: "How can I make a backup of the database in Postgres?",
    mustContain: ["Postgres"], mustMatch: "\\?\\s*$", mustNotMatch: "pg_dump|\\n"
  },
  {
    id: "rw-en-message", lang: "en", style: "default", targets: ["R2", "R3"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["tell Sarah that I can not come to the meeting tomorrow because I have an appointment by the doctor"],
    expected: "Tell Sarah that I can't come to the meeting tomorrow because I have a doctor's appointment.",
    mustContain: ["Sarah", "tomorrow", "doctor"], mustNotContain: ["Dear", "Hi Sarah", "regards", "apologize", "sorry"]
  },
  {
    id: "rw-en-numbers", lang: "en", style: "default", targets: ["R4"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["The offer is for twelve licenses for eighty nine euros per month and it runs until end of March."],
    expected: "The offer is for 12 licenses at 89 euros per month and runs until the end of March.",
    mustMatch: "(12|twelve)[^\\n]*(89|eighty-nine)[^\\n]*end of March", mustNotMatch: "\\b(2025|2026|90|100|1068)\\b"
  },
  {
    id: "rw-de-colloquial", lang: "de", style: "default", targets: ["R9", "R1", "R3"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["Also wegen dem Termin morgen, da wollte ich halt fragen, ob wir den nicht verschieben können, weil ich hab da irgendwie keine Zeit."],
    expected: "Ich wollte fragen, ob wir den Termin morgen verschieben können, weil ich keine Zeit habe.",
    mustContain: ["Termin", "morgen", "verschieben", "keine Zeit"], mustNotContain: ["meeting", "tomorrow", "halt", "irgendwie"], mustNotMatch: "wegen dem"
  },
  {
    id: "rw-de-du", lang: "de", style: "default", targets: ["R6", "R9"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["kannst du mir bitte noch mal die Präsentation schicken, die wo du für den Kunden gemacht hast"],
    expected: "Kannst du mir bitte noch einmal die Präsentation schicken, die du für den Kunden gemacht hast?",
    mustContain: ["du", "Präsentation", "Kunden"], mustNotContain: ["Sie", "Ihnen", "die wo"]
  },
  {
    id: "rw-de-mixed", lang: "de", style: "default", targets: ["R1", "R5", "C14"], maxWer: 1, levels: ["rewrite", "restructure"],
    spoken: ["wir müssen noch das Logging im Backend fixen, weil die Errors gar nicht im Monitoring ankommen"],
    // Whisper hears "Backend" in this voice as "Bucket", even with it as a prompt term; not cleanup's job.
    terms: ["Monitoring"],
    expected: "Wir müssen noch das Logging im Backend fixen, weil die Errors gar nicht im Monitoring ankommen.",
    mustContain: ["Logging", "Monitoring"], mustNotContain: ["Protokollierung", "we need", "Überwachung"]
  },

  // ---------- Restructure level only ----------
  {
    id: "rs-en-llm-prompt", lang: "en", style: "default", targets: ["R10", "R2", "C17"], maxWer: 1, levels: ["restructure"], pauseMs: 1_200,
    spoken: [
      "So I have a problem with the login page",
      "because when the user clicks on the button after his session is expired then it gives only a white screen",
      "and I want that you check the auth handler and make a redirect to the login instead."
    ],
    terms: ["auth handler"],
    expected: "There is a problem with the login page: when a user clicks the button after their session has expired, they only see a white screen. Please check the auth handler and redirect them to the login page instead.",
    mustContain: ["login", "session", "auth handler", "redirect"],
    mustNotMatch: "it gives only|want that you|```"
  },
  {
    id: "rs-en-letter", lang: "en", style: "default", targets: ["R10", "R9", "R2", "C17"], maxWer: 1, levels: ["restructure"], pauseMs: 1_200,
    spoken: [
      "I am writing you because since two weeks we did not become the actual invoice",
      "and our accounting needs it until Friday",
      "otherwise we cannot pay it in this month."
    ],
    expected: "I am writing because we still have not received the current invoice after two weeks. Our accounting department needs it by Friday; otherwise, we cannot pay it this month.",
    mustContain: ["invoice", "accounting", "Friday"],
    mustNotContain: ["become", "actual", "Dear", "Sincerely", "regards"],
    mustNotMatch: "since (2|two) weeks|until Friday"
  },
  {
    id: "rs-de-rambling", lang: "de", style: "default", targets: ["R10", "R6", "R1", "C17"], maxWer: 1, levels: ["restructure"], pauseMs: 1_200,
    spoken: [
      "Also das Problem ist halt dass wir gestern",
      "schon versucht haben das Update einzuspielen",
      "aber irgendwie der Server hat dann immer einen Timeout geworfen und deshalb müssen wir erst mal die Logs anschauen bevor du weitermachst."
    ],
    terms: ["Timeout", "Logs"],
    expected: "Gestern haben wir bereits versucht, das Update einzuspielen, aber der Server hat immer einen Timeout geworfen. Deshalb müssen wir zuerst die Logs prüfen, bevor du weitermachst.",
    mustContain: ["Update", "Server", "Timeout", "Logs", "du"],
    mustNotContain: ["halt", "irgendwie", "Sie", "yesterday"]
  }
];

export const CLEANUP_FIXTURES: CleanupFixtureSpec[] = specs.map(({ spoken, pauseMs, ...spec }) => ({
  ...spec,
  parts: pauseMs ? sayPaused(spec.lang, pauseMs, ...spoken) : say(spec.lang, ...spoken),
  promptTerms: spec.terms,
  expectSpeech: true
}));
