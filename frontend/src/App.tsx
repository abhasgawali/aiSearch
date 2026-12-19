import { BrowserRouter, Route, Routes } from 'react-router-dom'
import './App.css'
import Auth from './pages/Auth'
import Dashboard from './pages/Dashboard'
import Landing from './pages/Landing'
import ProtectedRoute from './components/ProtectedRoute'
import { ToastProvider } from './lib/ToastContext'

function App() {


  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path='/' element={<Landing/>} />
          <Route path='/auth' element={<Auth/>} />
          <Route path='/ask' element={<ProtectedRoute><Dashboard/></ProtectedRoute>} />
          <Route path='/ask/:id' element={<ProtectedRoute><Dashboard/></ProtectedRoute>} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}

export default App
