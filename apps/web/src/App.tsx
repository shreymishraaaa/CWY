import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/AppShell';
import { GardenShell } from '@/components/GardenShell';
import { GuestOnly, RequireAuth } from '@/components/AuthGate';
import { LandingPage } from '@/pages/LandingPage';
import { OnboardingPage } from '@/pages/OnboardingPage';
import { StartPage } from '@/pages/StartPage';
import { LoginPage } from '@/pages/LoginPage';
import { SignupPage } from '@/pages/SignupPage';
import { ForgotPasswordPage } from '@/pages/ForgotPasswordPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import VerifyEmailPage from '@/pages/VerifyEmailPage';
import { EmailVerificationResultPage } from '@/pages/EmailVerificationResultPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { ExamPage } from '@/pages/ExamPage';
import { ReportPage } from '@/pages/ReportPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { HomePage } from '@/pages/HomePage';
import { WeeklySheetPage } from '@/pages/WeeklySheetPage';
import { ProgressDashboardPage } from '@/pages/ProgressDashboardPage';
import { TeacherDashboardPage } from '@/pages/TeacherDashboardPage';
import { TeacherAnalyticsPage } from '@/pages/TeacherAnalyticsPage';
import { PTMReportPage } from '@/pages/PTMReportPage';
import { ReviewQueuePage } from '@/pages/ReviewQueuePage';
import { AuthorQuestionPage } from '@/pages/AuthorQuestionPage';
import { PracticeModePage } from '@/pages/PracticeModePage';
import { PastPapersPage } from '@/pages/PastPapersPage';
import { ScaffoldPage } from '@/pages/ScaffoldPage';
import { ScaffoldModePage } from '@/pages/ScaffoldModePage';
import { ChallengePage } from '@/pages/ChallengePage';
import { DiagnosticPage } from '@/pages/DiagnosticPage';
import { DrillsPage } from '@/pages/DrillsPage';
import { DoubtPage } from '@/pages/DoubtPage';
import { StudyPage } from '@/pages/StudyPage';
import { TaskCardsPage } from '@/pages/TaskCardsPage';

export default function App() {
  return (
    <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        {/* ── Signed-out only. An active session never sits here; GuestOnly
            forwards it to /home or /teacher (requirement 10). ── */}
        <Route
          path="/"
          element={
            <GuestOnly>
              <LandingPage />
            </GuestOnly>
          }
        />
        <Route
          path="/login"
          element={
            <GuestOnly>
              <LoginPage />
            </GuestOnly>
          }
        />
        <Route
          path="/signup"
          element={
            <GuestOnly>
              <SignupPage />
            </GuestOnly>
          }
        />
        <Route
          path="/forgot-password"
          element={
            <GuestOnly>
              <ForgotPasswordPage />
            </GuestOnly>
          }
        />

        {/* Reset links may be opened while a user still has a session, so this
            route must remain public rather than sitting behind GuestOnly. */}
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        {/* Better Auth redirects email links here on both success and failure.
            It stays public because an expired link may be opened without a session. */}
        <Route path="/email-verification" element={<EmailVerificationResultPage />} />

        {/* ── Signed in, but still working through the sign-up flow. Each of
            these is exempt from the very check it exists to satisfy. ── */}
        <Route element={<RequireAuth stage="session" />}>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
        </Route>
        <Route element={<RequireAuth stage="verified" />}>
          <Route path="/onboarding" element={<OnboardingPage />} />
        </Route>

        {/* ── The app proper: signed in, verified, onboarded. ── */}
        <Route element={<RequireAuth />}>
          <Route path="/start" element={<StartPage />} />
          {/* Profile & settings — standalone, serves both roles. */}
          <Route path="/settings" element={<SettingsPage />} />
          {/* Exam taking is intentionally chrome-free (focused, full-bleed). */}
          <Route path="/exam/:spId" element={<ExamPage />} />

          {/* Student app — the Daily Garden sidebar shell. */}
          <Route element={<GardenShell />}>
            <Route path="/home" element={<HomePage />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/sheets/:weekKey" element={<WeeklySheetPage />} />
            <Route path="/sheets" element={<WeeklySheetPage />} />
            <Route path="/papers" element={<PastPapersPage />} />
            <Route path="/progress" element={<ProgressDashboardPage />} />
            <Route path="/practice" element={<PracticeModePage />} />
            <Route path="/study" element={<StudyPage />} />
            <Route path="/cards" element={<TaskCardsPage />} />
            <Route path="/challenge" element={<ChallengePage />} />
            <Route path="/drills" element={<DrillsPage />} />
            <Route path="/doubt" element={<DoubtPage />} />
            <Route path="/diagnostic" element={<DiagnosticPage />} />
            <Route path="/scaffold" element={<ScaffoldModePage />} />
            <Route path="/scaffold/:subtopicId" element={<ScaffoldPage />} />
            <Route path="/reports/:spId" element={<ReportPage />} />
          </Route>

          {/* Teacher app — the top-bar app shell. */}
          <Route element={<AppShell />}>
            <Route path="/teacher/papers/:paperId" element={<TeacherDashboardPage />} />
            <Route path="/teacher" element={<TeacherDashboardPage />} />
            <Route path="/teacher/analytics" element={<TeacherAnalyticsPage />} />
            <Route path="/teacher/ptm/:studentId" element={<PTMReportPage />} />
            <Route path="/teacher/reports" element={<ReviewQueuePage />} />
            <Route path="/teacher/author" element={<AuthorQuestionPage />} />
          </Route>
        </Route>

        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
