import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import Today from './pages/Today';
import Calendar from './pages/Calendar';
import EntryDetail from './pages/EntryDetail';
import Tasks from './pages/Tasks';
import Notes from './pages/Notes';
import Events from './pages/Events';
import EventDetail from './pages/EventDetail';
import Labels from './pages/Labels';
import Planning from './pages/Planning';
import Settings from './pages/Settings';
import Ai from './pages/Ai';

export default function App() {
  const token = useAuth((state) => state.token);
  return (
    <Routes>
      <Route path="/login" element={token ? <Navigate to="/" replace /> : <Login />} />
      <Route element={token ? <Layout /> : <Navigate to="/login" replace />}>
        <Route path="/" element={<Today />} />
        <Route path="/calendar" element={<Calendar />} />
        <Route path="/calendar/entries/:id" element={<EntryDetail />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/notes" element={<Notes />} />
        <Route path="/events" element={<Events />} />
        <Route path="/events/:id" element={<EventDetail />} />
        <Route path="/labels" element={<Labels />} />
        <Route path="/planning" element={<Planning />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/ai" element={<Ai />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}