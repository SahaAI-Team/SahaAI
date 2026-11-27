import { useState } from "react";
import { Star } from "lucide-react";
import { motion } from "framer-motion";

export default function RatingInput({ value, onChange }) {
  const [hover, setHover] = useState(0);
  const display = hover || value;

  return (
    <div className="rating-input" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <motion.button
          key={n}
          type="button"
          whileTap={{ scale: 0.85 }}
          whileHover={{ scale: 1.12 }}
          onMouseEnter={() => setHover(n)}
          onFocus={() => setHover(n)}
          onClick={() => onChange(n)}
          aria-label={`Rate ${n} out of 5`}
          className="rating-input-btn"
        >
          <Star
            size={28}
            strokeWidth={1.6}
            fill={n <= display ? "currentColor" : "none"}
            className={n <= display ? "star-filled" : "star-empty"}
          />
        </motion.button>
      ))}
    </div>
  );
}
