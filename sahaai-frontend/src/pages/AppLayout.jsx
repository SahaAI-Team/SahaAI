import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import Navbar from "../components/Navbar";
import ChatWidget from "../components/ChatWidget";
import ReviewPrompt from "../components/ReviewPrompt";

export default function AppLayout() {
  const location = useLocation();
  // a new screen starts at the top (otherwise switching tabs keeps the old page's scroll position)
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  return (
    <div className="app-shell">
      <Navbar />
      <motion.main
        key={location.pathname}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: "easeOut" }}
        className="app-main container"
      >
        <Outlet />
      </motion.main>
      <ReviewPrompt />
      <ChatWidget />
    </div>
  );
}
