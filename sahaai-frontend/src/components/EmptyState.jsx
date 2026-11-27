import { motion } from "framer-motion";

export default function EmptyState({ icon: Icon, title, hint, action }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className="empty-state"
    >
      {Icon && (
        <div className="empty-state-icon">
          <Icon size={22} strokeWidth={1.8} />
        </div>
      )}
      <h3>{title}</h3>
      {hint && <p>{hint}</p>}
      {action}
    </motion.div>
  );
}
