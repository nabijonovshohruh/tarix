import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Header } from "../../components/layout/Header";
import { Card } from "../../components/common/Card";
import { Button } from "../../components/common/Button";
import { Spinner } from "../../components/common/Spinner";
import { GuestLock } from "../../components/common/GuestLock";
import { uz } from "../../i18n/uz";
import { checkAnswer, getTest, submitTest } from "../../api/tests";
import { ApiError } from "../../api/client";
import { CorrectOption, Test } from "../../api/types";
import { useAuth } from "../../context/AuthContext";

const optionKeys: CorrectOption[] = ["A", "B", "C", "D"];

interface AnswerFeedback {
  isCorrect: boolean;
  correctAnswer: CorrectOption;
}

// Resume support is purely client-side (localStorage), not a backend table —
// it only needs to survive the same device/browser being reopened, and
// keeping it off the server avoids yet another write path on every answer
// click. Keyed by student so a shared device can't bleed one account's
// progress into another's.
function progressKey(studentId: string, testId: string) {
  return `testProgress:${studentId}:${testId}`;
}

function loadSavedAnswers(studentId: string, testId: string): Record<string, CorrectOption> | null {
  try {
    const raw = localStorage.getItem(progressKey(studentId, testId));
    return raw ? (JSON.parse(raw) as Record<string, CorrectOption>) : null;
  } catch {
    return null;
  }
}

function saveProgress(studentId: string, testId: string, answers: Record<string, CorrectOption>) {
  try {
    localStorage.setItem(progressKey(studentId, testId), JSON.stringify(answers));
  } catch {
    // Storage full/unavailable (e.g. private mode) — resume is a nice-to-have, not required to take the test.
  }
}

function clearProgress(studentId: string, testId: string) {
  try {
    localStorage.removeItem(progressKey(studentId, testId));
  } catch {
    // ignore
  }
}

function optionClasses(key: CorrectOption, selected: CorrectOption | undefined, feedback: AnswerFeedback | undefined) {
  if (feedback) {
    if (key === feedback.correctAnswer) {
      return "border-emerald-500 bg-emerald-50 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300";
    }
    if (key === selected && !feedback.isCorrect) {
      return "border-red-500 bg-red-50 dark:bg-red-900/30 text-red-800 dark:text-red-300";
    }
    return "border-slate-200 opacity-60 dark:border-slate-800 text-slate-900 dark:text-slate-100";
  }
  return selected === key
    ? "border-brand-500 bg-brand-50 dark:bg-brand-900/30 text-slate-900 dark:text-slate-100"
    : "border-slate-200 text-slate-900 hover:border-brand-300 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-100 dark:hover:border-brand-700 dark:hover:bg-slate-800/60";
}

export function TestTakingScreen() {
  const { testId } = useParams<{ testId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [test, setTest] = useState<Test | null>(null);
  const [locked, setLocked] = useState(false);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, CorrectOption>>({});
  const [feedback, setFeedback] = useState<Record<string, AnswerFeedback>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Non-null while waiting for the student to pick "start over" vs "resume"
  // for a previously-saved in-progress attempt found in localStorage.
  const [resumePrompt, setResumePrompt] = useState<Record<string, CorrectOption> | null>(null);

  useEffect(() => {
    if (!testId) return;
    getTest(testId)
      .then(({ test }) => setTest(test))
      .catch((err) => {
        // A guest hitting a paid topic (e.g. via direct URL, since the list
        // screen already hides the link) — show the lock screen instead of
        // a raw error. The list screen is the primary defense; this is the
        // fallback for whoever bypasses it.
        if (err instanceof ApiError && err.status === 403) setLocked(true);
      });
  }, [testId]);

  useEffect(() => {
    if (!test || !user) return;
    const saved = loadSavedAnswers(user.id, test.id);
    if (!saved) return;
    const stillValid = Object.fromEntries(
      Object.entries(saved).filter(([qId]) => (test.questions ?? []).some((q) => q.id === qId))
    );
    if (Object.keys(stillValid).length > 0) setResumePrompt(stillValid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [test?.id, user?.id]);

  if (locked) {
    return (
      <div>
        <Header title={uz.nav.tests} showBack />
        <GuestLock />
      </div>
    );
  }

  if (!test) return <Spinner />;

  const questions = test.questions ?? [];

  if (resumePrompt) {
    const resume = () => {
      setAnswers(resumePrompt);
      const firstUnanswered = questions.findIndex((q) => resumePrompt[q.id] === undefined);
      setIndex(firstUnanswered === -1 ? Math.max(0, questions.length - 1) : firstUnanswered);
      setResumePrompt(null);
    };
    const startOver = () => {
      if (user) clearProgress(user.id, test.id);
      setResumePrompt(null);
    };
    return (
      <div>
        <Header title={test.title} showBack />
        <div className="space-y-4 p-4">
          <Card className="space-y-4 text-center">
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Siz bu testni avval boshlab, oxiriga yetkazmagansiz. Qolgan joyidan davom ettirasizmi yoki boshidan
              boshlaymizmi?
            </p>
            <div className="flex gap-3">
              <Button variant="secondary" onClick={startOver} className="flex-1">
                Boshidan boshlash
              </Button>
              <Button onClick={resume} className="flex-1">
                Davom ettirish
              </Button>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  const question = questions[index];
  const selected = question ? answers[question.id] : undefined;
  const questionFeedback = question ? feedback[question.id] : undefined;
  const isLast = index === questions.length - 1;
  const unansweredCount = questions.length - Object.keys(answers).length;
  const firstUnansweredIndex = questions.findIndex((q) => answers[q.id] === undefined);

  const selectOption = async (option: CorrectOption) => {
    if (!question || feedback[question.id]) return;
    const updatedAnswers = { ...answers, [question.id]: option };
    setAnswers(updatedAnswers);
    if (user) saveProgress(user.id, test.id, updatedAnswers);
    try {
      const result = await checkAnswer(question.id, option);
      setFeedback((prev) => ({ ...prev, [question.id]: result }));
    } catch {
      // Instant feedback is a bonus, not required to proceed — leave the
      // recorded answer in place even if the check call fails.
    }
  };

  // Jumps to the first unanswered question instead of submitting when the
  // test isn't complete — a silently-disabled button gives no clue why it
  // won't work, which is especially painful on a long test (e.g. 450
  // questions) where one missed question is easy to lose track of.
  const handleFinishClick = () => {
    if (firstUnansweredIndex !== -1) {
      setIndex(firstUnansweredIndex);
      return;
    }
    handleFinish();
  };

  const handleFinish = async () => {
    if (!testId) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = Object.entries(answers).map(([questionId, selectedOption]) => ({
        questionId,
        selectedOption,
      }));
      const { result, grade } = await submitTest(testId, payload);
      if (user) clearProgress(user.id, testId);
      navigate(`/tests/${testId}/result/${result.id}`, { state: { grade, testTitle: test.title } });
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : uz.common.error);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <Header title={test.title} showBack />
      <div className="space-y-4 p-4">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          {uz.tests.question} {index + 1} {uz.tests.of} {questions.length}
        </p>

        {question && (
          <Card
            className={
              questionFeedback
                ? questionFeedback.isCorrect
                  ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30"
                  : "border-red-300 bg-red-50/60 dark:border-red-800 dark:bg-red-950/30"
                : ""
            }
          >
            <p className="mb-4 font-medium text-slate-900 dark:text-slate-100">{question.questionText}</p>
            <div className="space-y-2">
              {optionKeys.map((key) => (
                <button
                  key={key}
                  onClick={() => selectOption(key)}
                  disabled={Boolean(questionFeedback)}
                  className={`w-full rounded-xl border px-4 py-3 text-left text-sm transition disabled:cursor-default ${optionClasses(
                    key,
                    selected,
                    questionFeedback
                  )}`}
                >
                  <span className="font-semibold">{key}.</span>{" "}
                  {question[`option${key}` as keyof typeof question] as string}
                </button>
              ))}
            </div>
          </Card>
        )}

        {submitError && <p className="text-sm text-red-500">{submitError}</p>}
        {isLast && unansweredCount > 0 && (
          <p className="text-sm text-amber-600 dark:text-amber-400">
            Hali {unansweredCount} ta savolga javob berilmagan. Davom etish uchun pastdagi tugmani bosing.
          </p>
        )}

        <div className="flex gap-3">
          <Button
            variant="secondary"
            disabled={index === 0}
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            className="flex-1"
          >
            {uz.tests.previous}
          </Button>
          {isLast ? (
            <Button disabled={submitting} onClick={handleFinishClick} className="flex-1">
              {unansweredCount > 0 ? "Javobsiz savolga o'tish" : uz.tests.finish}
            </Button>
          ) : (
            <Button onClick={() => setIndex((i) => Math.min(questions.length - 1, i + 1))} className="flex-1">
              {uz.tests.next}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
