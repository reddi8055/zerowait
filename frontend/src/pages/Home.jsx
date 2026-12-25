import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChefHat, Utensils, Clock, MapPin, Sparkles, ArrowRight } from 'lucide-react';
import { TypewriterEffectSmooth } from '@/components/ui/typewriter-effect';
import { API } from '@/lib/api';
import { COUNTRY_CODES, normalizeAndValidatePhone } from '@/lib/phone';
export default function Home() {
  const navigate = useNavigate();
  
  // Auth state
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [countryCode, setCountryCode] = useState('+91');
  const [phone, setPhone] = useState('');
  
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loggedInUser, setLoggedInUser] = useState(null);

  // If user is already logged in, show them a welcome back screen instead of redirecting
  useEffect(() => {
    fetch(`${API}/api/auth/me`, { credentials: "include" })
      .then(res => res.json())
      .then(data => {
        if (data.user) {
          setLoggedInUser(data.user);
        }
      })
      .catch(() => {});
  }, []);

  const handleContinue = () => {
    if (!loggedInUser) return;
    if (loggedInUser.role === 'admin') navigate('/admin');
    else if (loggedInUser.role === 'restaurant') navigate('/restaurant-portal');
    else navigate('/map');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    let payload;
    if (isLogin) {
      payload = { email: email.trim(), password };
    } else {
      if (!name.trim()) {
        setError('Full name is required.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      const phoneCheck = normalizeAndValidatePhone(phone, countryCode);
      if (!phoneCheck.valid) {
        setError(phoneCheck.error);
        return;
      }
      payload = {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
        phone: phoneCheck.normalized,
        countryCode,
        role: 'user',
      };
    }

    setLoading(true);

    try {
      const endpoint = isLogin ? '/api/auth/login' : '/api/auth/register';

      const response = await fetch(`${API}${endpoint}`, { 
        credentials: "include", 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Something went wrong');
      }

      const userRole = data.user.role;
      if (userRole === 'admin') navigate('/admin');
      else if (userRole === 'restaurant') navigate('/restaurant-portal');
      else navigate('/map');
      
      window.location.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col bg-background">
      {/* Hero Video Section */}
      <div className="relative w-full h-screen overflow-hidden">
        <video 
          src="/hero-video.mp4" 
          autoPlay 
          loop 
          muted 
          playsInline
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-black/50 z-10" />
        
        <div className="absolute inset-0 flex flex-col items-center justify-center z-20 pb-16 px-4">
           <h1 className="text-7xl md:text-9xl font-black text-white tracking-tighter drop-shadow-2xl mb-6 lowercase italic">zerowait</h1>
           <TypewriterEffectSmooth 
             words={[
               { text: "india's", className: "text-white drop-shadow-lg" },
               { text: "fastest", className: "text-white drop-shadow-lg" },
               { text: "way", className: "text-white drop-shadow-lg" },
               { text: "to", className: "text-white drop-shadow-lg" },
               { text: "answer", className: "text-white drop-shadow-lg" },
               { text: "hunger.", className: "text-orange-500 drop-shadow-lg" }
             ]}
             className="my-0 mb-12"
             cursorClassName="bg-orange-500"
           />
           <div className="flex flex-col md:flex-row space-y-4 md:space-y-0 space-x-0 md:space-x-8 w-full md:w-auto mt-2">
             <button 
               onClick={() => window.scrollTo({ top: window.innerHeight, behavior: 'smooth' })}
               className="w-full md:w-48 h-12 rounded-full bg-orange-500 text-white font-bold text-sm hover:bg-orange-600 transition-all shadow-[0_0_20px_rgba(249,115,22,0.4)] hover:shadow-[0_0_30px_rgba(249,115,22,0.6)] hover:-translate-y-1"
             >
               Login
             </button>
             <button 
               onClick={() => navigate('/map')}
               className="w-full md:w-48 h-12 rounded-full bg-transparent border-2 border-white/60 text-white font-bold text-sm hover:bg-white/10 hover:border-white transition-all hover:-translate-y-1"
             >
               Find Restaurants
             </button>
           </div>
        </div>

        {/* Scroll down indicator */}
        <div 
          className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20 animate-bounce flex flex-col items-center text-white/90 cursor-pointer hover:text-white transition-colors" 
          onClick={() => window.scrollTo({ top: window.innerHeight, behavior: 'smooth' })}
        >
          <span className="text-sm font-medium mb-1 tracking-wide">Scroll down</span>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
        </div>
      </div>

      <div className="min-h-screen flex flex-col lg:flex-row overflow-hidden bg-background">
      
      {/* LEFT SIDE: Animated Visuals */}
      <div className="flex-1 relative hidden lg:flex flex-col items-center justify-center p-12 overflow-hidden bg-white">
        {/* Background Decorative Elements */}
        <div className="absolute top-0 left-0 w-full h-full overflow-hidden opacity-30 pointer-events-none">
          <div className="absolute -top-20 -left-20 w-96 h-96 bg-orange-200 rounded-full blur-[100px]"></div>
          <div className="absolute top-1/2 -right-20 w-80 h-80 bg-primary/20 rounded-full blur-[80px]"></div>
          <div className="absolute -bottom-20 left-1/3 w-96 h-96 bg-yellow-200 rounded-full blur-[100px]"></div>
        </div>

        {/* Floating Icons Configuration */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-1/4 left-1/4 animate-bounce-slow text-primary/40 rotate-12">
            <ChefHat size={64} />
          </div>
          <div className="absolute top-1/3 right-1/4 animate-pulse-slow text-yellow-500/40 -rotate-12" style={{ animationDelay: '1s' }}>
            <Utensils size={48} />
          </div>
          <div className="absolute bottom-1/3 left-1/3 animate-bounce-slow text-green-500/40 rotate-45" style={{ animationDelay: '2s' }}>
            <Clock size={56} />
          </div>
          <div className="absolute bottom-1/4 right-1/3 animate-pulse-slow text-orange-400/40 -rotate-45" style={{ animationDelay: '1.5s' }}>
            <MapPin size={40} />
          </div>
        </div>

        {/* Hero Text Content */}
        <div className="relative z-10 max-w-xl text-center space-y-6">
          <div className="inline-flex items-center gap-2 bg-orange-50 text-primary font-bold px-4 py-2 rounded-full text-sm mb-4 border border-orange-100 shadow-sm animate-fade-in-up">
            <Sparkles size={16} /> The future of dining is here
          </div>
          <h1 className="text-6xl font-black text-text-charcoal leading-tight animate-fade-in-up" style={{ animationDelay: '0.1s' }}>
            Zero Wait.<br />
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary to-orange-400">
              Maximum Taste.
            </span>
          </h1>
          <p className="text-xl text-gray-500 leading-relaxed animate-fade-in-up" style={{ animationDelay: '0.2s' }}>
            Pre-book your table. Pre-order your meal. Walk in and sit down to hot, fresh food instantly.
          </p>
        </div>

        {/* Animated Stats */}
        <div className="absolute bottom-12 flex gap-6 w-full justify-center px-12 z-20">
          <div className="glass-card px-6 py-4 rounded-3xl animate-fade-in-up shadow-xl border-white/60 hover:-translate-y-2 transition-transform duration-300" style={{ animationDelay: '0.4s' }}>
            <div className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-primary to-orange-400">50+</div>
            <div className="text-xs font-bold text-gray-500 uppercase mt-1">Partner Restaurants</div>
          </div>
          <div className="glass-card px-6 py-4 rounded-3xl animate-fade-in-up shadow-xl border-white/60 hover:-translate-y-2 transition-transform duration-300" style={{ animationDelay: '0.5s' }}>
            <div className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-green-400 to-green-600">10k+</div>
            <div className="text-xs font-bold text-gray-500 uppercase mt-1">Happy Customers</div>
          </div>
          <div className="glass-card px-6 py-4 rounded-3xl animate-fade-in-up shadow-xl border-white/60 hover:-translate-y-2 transition-transform duration-300" style={{ animationDelay: '0.6s' }}>
            <div className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-yellow-400 to-orange-400">0 min</div>
            <div className="text-xs font-bold text-gray-500 uppercase mt-1">Average Wait Time</div>
          </div>
        </div>
      </div>

      {/* RIGHT SIDE: Auth Form */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-12 relative z-20">
        
        <div className="glass-card w-full max-w-md p-8 sm:p-10 rounded-[2rem] shadow-2xl border-white/50 animate-fade-in-up" style={{ animationDelay: '0.3s' }}>
          {loggedInUser ? (
            <div className="text-center">
              <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6">
                <Sparkles className="text-primary" size={32} />
              </div>
              <h2 className="text-3xl font-black text-gray-800 mb-2">
                Welcome back, {loggedInUser.name || 'User'}!
              </h2>
              <p className="text-gray-500 mb-8">
                You are currently logged in as {loggedInUser.role}.
              </p>
              <button 
                onClick={handleContinue}
                className="w-full bg-gradient-to-r from-primary to-orange-500 text-white font-black py-4 rounded-2xl hover:shadow-lg hover:shadow-orange-200 transition-all hover:-translate-y-1 mt-8 group flex justify-center items-center gap-2"
              >
                Continue to Dashboard
                <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />
              </button>
            </div>
          ) : (
            <>
              <div className="text-center mb-8">
                <h2 className="text-3xl font-black text-gray-800 mb-2">
                  {isLogin ? 'Welcome Back' : 'Create Account'}
                </h2>
                <p className="text-gray-500">
                  {isLogin ? 'Log in to manage your bookings' : 'Join Zero Wait and skip the line'}
                </p>
              </div>

              {error && (
                <div className="bg-red-50 text-red-600 p-4 rounded-2xl text-sm mb-6 font-bold border border-red-100 flex items-center justify-center animate-shake">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5">
                {!isLogin && (
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-400 uppercase tracking-wider ml-1">Full Name</label>
                    <input 
                      type="text" 
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-5 py-4 rounded-2xl bg-white/50 border border-gray-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all" 
                      placeholder="Enter your name" 
                    />
                  </div>
                )}
                
                <div className="space-y-1">
                  <label className="text-xs font-bold text-gray-400 uppercase tracking-wider ml-1">Email Address</label>
                  <input 
                    type="email" 
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full px-5 py-4 rounded-2xl bg-white/50 border border-gray-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all" 
                    placeholder="you@example.com" 
                  />
                </div>
                
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-400 uppercase tracking-wider ml-1">Password</label>
                    <input 
                      type="password" 
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-5 py-4 rounded-2xl bg-white/50 border border-gray-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all" 
                      placeholder="••••••••" 
                    />
                  </div>

                {!isLogin && (
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-gray-400 uppercase tracking-wider ml-1">
                      WhatsApp / Phone Number *
                    </label>
                    <div className="flex gap-2">
                      <select
                        aria-label="Country code"
                        value={countryCode}
                        onChange={(e) => setCountryCode(e.target.value)}
                        className="px-3 py-4 rounded-2xl bg-white/50 border border-gray-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm font-semibold"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.code}>{c.code}</option>
                        ))}
                      </select>
                      <input
                        type="tel"
                        required
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="flex-1 px-5 py-4 rounded-2xl bg-white/50 border border-gray-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/50 transition-all"
                        placeholder="9876543210"
                        maxLength={18}
                      />
                    </div>
                    <p className="text-[11px] text-gray-400 ml-1">
                      Used to send your ZeroWait booking confirmation via WhatsApp
                    </p>
                  </div>
                )}


                <button 
                  type="submit" 
                  disabled={loading}
                  className="w-full bg-gradient-to-r from-primary to-orange-500 text-white font-black py-4 rounded-2xl hover:shadow-lg hover:shadow-orange-200 transition-all hover:-translate-y-1 mt-8 disabled:opacity-50 disabled:hover:translate-y-0 group flex justify-center items-center gap-2"
                >
                  {loading ? 'Processing...' : (isLogin ? 'Log In' : 'Sign Up')}
                  {!loading && <ArrowRight size={20} className="group-hover:translate-x-1 transition-transform" />}
                </button>
              </form>

              <div className="mt-8 text-center">
                <button 
                  type="button"
                  onClick={() => {
                    setIsLogin(!isLogin);
                    setError('');
                    setPhone('');
                  }} 
                  className="text-gray-500 font-medium hover:text-gray-800 transition-colors"
                >
                  {isLogin ? "Don't have an account? " : "Already have an account? "}
                  <span className="text-primary font-bold underline decoration-orange-200 underline-offset-4">{isLogin ? 'Sign up' : 'Log in'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
