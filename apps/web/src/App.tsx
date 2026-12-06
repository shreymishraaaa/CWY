import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { tenant } from '@/lib/tenant';
import { AppShell } from '@/components/AppShell';
import { AdminShell } from '@/components/AdminShell';
import { RoleShell } from '@/components/RoleShell';
import { GardenShell } from '@/components/GardenShell';
import { GuestOnly, RequireAuth, RequireSurface } from '@/components/AuthGate';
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
import { TeacherPapersPage } from '@/pages/TeacherPapersPage';
import { TeacherAnalyticsPage } from '@/pages/TeacherAnalyticsPage';
import { PTMReportPage } from '@/pages/PTMReportPage';
import { ReviewQueuePage } from '@/pages/ReviewQueuePage';
import { AuthorQuestionPage } from '@/pages/AuthorQuestionPage';
import { TeacherPastRecordsPage } from '@/pages/TeacherPastRecordsPage';
import { PracticeModePage } from '@/pages/PracticeModePage';
import { PastPapersPage } from '@/pages/PastPapersPage';
import { AssignedPapersPage } from '@/pages/AssignedPapersPage';
import { ScaffoldPage } from '@/pages/ScaffoldPage';
import { ScaffoldModePage } from '@/pages/ScaffoldModePage';
import { ChallengePage } from '@/pages/ChallengePage';
import { DiagnosticPage } from '@/pages/DiagnosticPage';
import { DrillsPage } from '@/pages/DrillsPage';
import { QuestionBankPage } from '@/pages/QuestionBankPage';
import { DoubtPage } from '@/pages/DoubtPage';
import { BooksPage } from '@/pages/BooksPage';
import { TaskCardsPage } from '@/pages/TaskCardsPage';
import { ChangePasswordPage } from '@/pages/ChangePasswordPage';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ChooseWorkspacePage } from '@/pages/ChooseWorkspacePage';
import { PlatformSchoolsPage } from '@/pages/admin/PlatformSchoolsPage';
import { PlatformStaffPage } from '@/pages/admin/PlatformStaffPage';
import { SchoolRosterPage } from '@/pages/admin/SchoolRosterPage';
import { SchoolStaffPage } from '@/pages/admin/SchoolStaffPage';
import { SchoolClassroomsPage } from '@/pages/admin/SchoolClassroomsPage';
import { PlatformClassroomsPage } from '@/pages/admin/PlatformClassroomsPage';
import { CurriculumPage } from '@/pages/admin/CurriculumPage';
import { PlatformPapersPage } from '@/pages/admin/PlatformPapersPage';
import { PlatformPaperEditorPage } from '@/pages/admin/PlatformPaperEditorPage';
import { PlatformQuestionBankPage } from '@/pages/admin/PlatformQuestionBankPage';
import { PlatformHandwritingPage } from '@/pages/admin/PlatformHandwritingPage';
import { PlatformSyllabusPage } from '@/pages/admin/PlatformSyllabusPage';
import { SchoolSettingsPage } from '@/pages/admin/SchoolSettingsPage';
import { SchoolAuditPage } from '@/pages/admin/SchoolAuditPage';
import { SchoolBooksPage } from '@/pages/admin/SchoolBooksPage';
import { SupportSchoolLayout } from '@/components/admin/SupportSchool';

function LegacyRedirect({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}

function LegacyWeeklySheetRedirect() {
  const { weekKey = '' } = useParams();
  return <Navigate to={`/practice/weekly-sheet/${weekKey}`} replace />;
}

function LegacyScaffoldRedirect() {
  const { subtopicId = '' } = useParams();
  return <Navigate to={`/learn/basics/${subtopicId}`} replace />;
}

function TeacherPaperAnalyticsRedirect() {
  const { paperId = '' } = useParams();
  return <Navigate to={`/teacher/analytics?paperId=${encodeURIComponent(paperId)}`} replace />;
}

export default function App() {
  return (
    <BrowserRouter
      basename={tenant.basename}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Routes>
        <Route
          path="/"
          element={
            <GuestOnly>{tenant.slug ? <LoginPage box="STUDENT" /> : <LandingPage />}</GuestOnly>
          }
        />
        <Route
          path="/login"
          element={
            <GuestOnly>
              <LoginPage box="STUDENT" />
            </GuestOnly>
          }
        />
        <Route
          path="/staff"
          element={
            <GuestOnly>
              <LoginPage box="STAFF" />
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

        <Route path="/reset-password" element={<ResetPasswordPage />} />

        <Route path="/email-verification" element={<EmailVerificationResultPage />} />

        <Route element={<RequireAuth stage="session" />}>
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/change-password" element={<ChangePasswordPage />} />
          <Route path="/choose-workspace" element={<ChooseWorkspacePage />} />
        </Route>
        <Route element={<RequireAuth stage="verified" />}>
          <Route path="/onboarding" element={<OnboardingPage />} />
        </Route>

        <Route element={<RequireAuth />}>
          <Route element={<RoleShell />}>
            <Route path="/settings" element={<SettingsPage />} />
          </Route>

          <Route element={<RequireSurface surface="STUDENT" />}>
            <Route path="/start" element={<StartPage />} />
            <Route path="/exam/:spId" element={<ExamPage />} />

            <Route element={<GardenShell />}>
              <Route path="/today" element={<DashboardPage />} />
              <Route path="/learn" element={<HomePage />} />
              <Route path="/learn/basics" element={<ScaffoldModePage />} />
              <Route path="/learn/basics/:subtopicId" element={<ScaffoldPage />} />
              <Route path="/learn/doubt" element={<DoubtPage />} />
              <Route path="/learn/books" element={<BooksPage />} />
              <Route path="/progress" element={<ProgressDashboardPage />} />
              <Route path="/practice" element={<PracticeModePage />} />
              <Route path="/practice/weak-areas" element={<DrillsPage />} />
              <Route path="/practice/question-bank" element={<QuestionBankPage />} />
              <Route path="/practice/cards" element={<TaskCardsPage />} />
              <Route path="/practice/weekly-sheet/:weekKey" element={<WeeklySheetPage />} />
              <Route path="/practice/weekly-sheet" element={<WeeklySheetPage />} />
              <Route path="/tests" element={<Navigate to="/tests/past-papers" replace />} />
              <Route path="/tests/past-papers" element={<PastPapersPage />} />
              <Route path="/tests/assigned" element={<AssignedPapersPage />} />
              <Route path="/tests/diagnostic" element={<DiagnosticPage />} />
              <Route path="/tests/challenge" element={<ChallengePage />} />
              <Route path="/reports/:spId" element={<ReportPage />} />

              <Route path="/home" element={<LegacyRedirect to="/learn" />} />
              <Route path="/dashboard" element={<LegacyRedirect to="/today" />} />
              <Route path="/papers" element={<LegacyRedirect to="/tests/past-papers" />} />
              <Route path="/cards" element={<Navigate to="/practice/cards" replace />} />
              <Route path="/drills" element={<Navigate to="/practice/weak-areas" replace />} />
              <Route path="/sheets" element={<Navigate to="/practice/weekly-sheet" replace />} />
              <Route path="/sheets/:weekKey" element={<LegacyWeeklySheetRedirect />} />
              <Route path="/challenge" element={<Navigate to="/tests/challenge" replace />} />
              <Route path="/diagnostic" element={<Navigate to="/tests/diagnostic" replace />} />
              <Route path="/doubt" element={<Navigate to="/learn/doubt" replace />} />
              <Route path="/scaffold" element={<LegacyRedirect to="/learn/basics" />} />
              <Route path="/scaffold/:subtopicId" element={<LegacyScaffoldRedirect />} />
              <Route path="/study" element={<Navigate to="/practice" replace />} />
            </Route>
          </Route>

          <Route element={<RequireSurface surface="ADMIN" />}>
            <Route element={<AdminShell />}>
              <Route
                path="/admin"
                element={
                  <Navigate to={tenant.slug ? '/admin/curriculum' : '/admin/schools'} replace />
                }
              />
              <Route
                path="/admin/schools"
                element={tenant.slug ? <NotFoundPage /> : <PlatformSchoolsPage />}
              />
              <Route
                path="/admin/schools/:slug"
                element={tenant.slug ? <NotFoundPage /> : <SupportSchoolLayout />}
              >
                <Route index element={<Navigate to="curriculum" replace />} />
                <Route path="curriculum" element={<CurriculumPage />} />
                <Route path="staff" element={<SchoolStaffPage />} />
                <Route path="classrooms" element={<SchoolClassroomsPage />} />
                <Route path="students" element={<SchoolRosterPage />} />
                <Route path="books" element={<SchoolBooksPage />} />
                <Route path="audit" element={<SchoolAuditPage />} />
              </Route>
              <Route
                path="/admin/students"
                element={tenant.slug ? <SchoolRosterPage /> : <NotFoundPage />}
              />
              <Route path="/admin/curriculum" element={<CurriculumPage />} />
              <Route
                path="/admin/syllabus"
                element={tenant.slug ? <NotFoundPage /> : <PlatformSyllabusPage />}
              />
              <Route
                path="/admin/papers"
                element={tenant.slug ? <NotFoundPage /> : <PlatformPapersPage />}
              />
              <Route
                path="/admin/papers/:id"
                element={tenant.slug ? <NotFoundPage /> : <PlatformPaperEditorPage />}
              />
              <Route
                path="/admin/question-bank"
                element={tenant.slug ? <NotFoundPage /> : <PlatformQuestionBankPage />}
              />
              <Route
                path="/admin/question-bank/:id"
                element={tenant.slug ? <NotFoundPage /> : <PlatformPaperEditorPage />}
              />
              <Route
                path="/admin/staff"
                element={tenant.slug ? <SchoolStaffPage /> : <PlatformStaffPage />}
              />
              <Route
                path="/admin/handwriting"
                element={tenant.slug ? <NotFoundPage /> : <PlatformHandwritingPage />}
              />
              <Route
                path="/admin/classrooms"
                element={tenant.slug ? <SchoolClassroomsPage /> : <PlatformClassroomsPage />}
              />
              <Route
                path="/admin/books"
                element={tenant.slug ? <SchoolBooksPage /> : <NotFoundPage />}
              />
              <Route
                path="/admin/settings"
                element={tenant.slug ? <SchoolSettingsPage /> : <NotFoundPage />}
              />
              <Route
                path="/admin/audit"
                element={tenant.slug ? <SchoolAuditPage /> : <NotFoundPage />}
              />
            </Route>
          </Route>

          <Route element={<RequireSurface surface="TEACHER" />}>
            <Route element={<AppShell />}>
              <Route path="/teacher" element={<Navigate to="/teacher/papers" replace />} />
              <Route
                path="/teacher/dashboard"
                element={<Navigate to="/teacher/papers" replace />}
              />
              <Route path="/teacher/papers" element={<TeacherPapersPage />} />
              <Route path="/teacher/papers/new" element={<TeacherPapersPage />} />
              <Route path="/teacher/papers/:paperId/edit" element={<TeacherPapersPage />} />
              <Route path="/teacher/papers/:paperId" element={<TeacherPaperAnalyticsRedirect />} />
              <Route path="/teacher/analytics" element={<TeacherAnalyticsPage />} />
              <Route path="/teacher/ptm/:studentId" element={<PTMReportPage />} />
              <Route path="/teacher/reports" element={<ReviewQueuePage />} />
              <Route path="/teacher/author" element={<AuthorQuestionPage />} />
              <Route path="/teacher/class" element={<SchoolRosterPage console="classTeacher" />} />
              <Route path="/teacher/past-records" element={<TeacherPastRecordsPage />} />
            </Route>
          </Route>
        </Route>

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
