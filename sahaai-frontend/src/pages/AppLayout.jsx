import { Fragment, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import Navbar from "../components/Navbar";
import ChatWidget, { DATA_CHANGED_EVENT } from "../components/ChatWidget";
import ReviewPrompt from "../components/ReviewPrompt";

export default function AppLayout() {
  const location = useLocation();
  // a new screen starts at the top (otherwise switching tabs keeps the old page's scroll position)
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // When the assistant changes something (files a complaint, books, pays…), reload the screen
  // that's open so it shows the change. The chat itself sits outside and keeps its conversation.
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    const bump = () => setRefreshKey((k) => k + 1);
    window.addEventListener(DATA_CHANGED_EVENT, bump);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, bump);
  }, []);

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
        <Fragment key={refreshKey}>
          <Outlet />
        </Fragment>
      </motion.main>
      <ReviewPrompt />
      <ChatWidget />
    </div>
  );
}
