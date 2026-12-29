import { MainLayout } from './components/Layout/MainLayout';
import { ToastContainer } from './components/Layout/Toast';
import './index.css';

function App() {
  return (
    <div className="dark">
      <MainLayout />
      <ToastContainer />
    </div>
  );
}

export default App;
