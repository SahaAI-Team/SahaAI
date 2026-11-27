# SahaAI Backend — Setup

## Install dependencies
```
npm install
```

Or individually:
```
npm install express cors dotenv cookie-parser bcryptjs jsonwebtoken mongoose
npm install --save-dev nodemon prettier
```

## Configure environment
Copy `.env` and fill in real values before running against anything but local dev:
- `MONGODB_URI` — MongoDB connection string (Mongoose). Left empty by default — set it to something like `mongodb://localhost:27017/sahaai` or your Atlas URI before starting the server.
- `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET` — set these to long random strings, never commit real secrets

## Run
```
npm run dev    # nodemon, auto-restarts on change
npm start      # plain node
```

On boot, `src/index.js` connects to MongoDB via Mongoose and starts the server. Mongoose creates the underlying collections/indexes (e.g. the unique index on `email`, `user_id`, `booking_id`) automatically from the schemas the first time each is written to — there's no manual table/migration bootstrap step like the old Postgres setup.

## Project structure
```
src/
  app.js                     Express app: middleware, routes, error handler
  index.js                   Entry point: env load + DB connect + server start
  db/
    db-connect.js            MongoDB connection (Mongoose)
  models/
    user-model.js            User schema/model + queries
    worker-profile-model.js  WorkerProfile schema/model + search/filter queries
    booking-model.js         Booking schema/model + status transitions
    feedback-model.js        Review + Complaint schemas/models, avg_rating recalculation
  controllers/
    healthcheck-controller.js
    auth-controller.js           register / login / logout / refresh / me
    worker-profile-controller.js create/update own profile, public search
    booking-controller.js        create/accept/reject/complete/cancel
    feedback-controller.js       submit review, file/view complaint
  routes/
    healthcheck-router.js
    auth-router.js
    worker-router.js
    booking-router.js
    feedback-router.js
  middlewares/
    auth-middleware.js       verifyJWT, authorizeRoles(...roles)
    error-middleware.js      global error handler (last app.use)
  utils/
    api-error.js             APIerror class
    api-response.js          APIresponse class
    async-handler.js         wraps async controllers, forwards errors to next()
    token.js                 access/refresh token generation
```

## Modules implemented so far

### 1. Auth (`/api/v1/auth`)
| Method | Route            | Auth | Notes |
|--------|------------------|------|-------|
| POST   | `/register`      | No   | body: fullName, email, phone?, password, role? (`household` default, or `worker`/`admin`) |
| POST   | `/login`         | No   | sets `accessToken`/`refreshToken` cookies |
| POST   | `/refresh-token` | No   | uses `refreshToken` cookie or body |
| POST   | `/logout`        | Yes  | clears cookies + stored refresh token |
| GET    | `/me`            | Yes  | returns the authenticated user |

### 2. Worker profiles (`/api/v1/workers`)
| Method | Route           | Auth              | Notes |
|--------|-----------------|-------------------|-------|
| GET    | `/`             | No                | search/filter: `?serviceType=&city=&minExperience=&maxHourlyRate=` |
| GET    | `/:id`          | No                | public profile by worker_profiles.id |
| POST   | `/profile`      | Yes (worker)      | create own profile (one per worker) |
| PATCH  | `/profile`      | Yes (worker)      | update own profile |
| GET    | `/me/profile`   | Yes (worker)      | fetch own profile |

`skills`, `bio` and `service_type` are exactly the fields the future Worker Recommendation Engine will embed for matching. `avg_rating` and `reliability_score` columns already exist, ready for the Reliability Score module.

### 3. Bookings (`/api/v1/bookings`) — all routes require login
| Method | Route         | Who              | Notes |
|--------|---------------|------------------|-------|
| POST   | `/`           | household        | body: workerId, serviceType, scheduleType (`one_time`/`recurring`), frequency?, startDate, endDate?, notes? |
| GET    | `/my`         | either           | lists bookings from the caller's side |
| GET    | `/:id`        | either party      | must be the household or worker on that booking |
| PATCH  | `/:id/status` | either party      | worker → `accepted`/`rejected`/`completed`; household → `cancelled` |

### 4. Reviews & complaints (`/api/v1`)
| Method | Route                          | Who               | Notes |
|--------|--------------------------------|-------------------|-------|
| POST   | `/reviews`                     | household         | one review per **completed** booking; auto-recalculates the worker's `avg_rating` |
| GET    | `/reviews/worker/:workerId`    | No                | public review list |
| POST   | `/complaints`                  | household         | `category`/`sentiment`/`priority` start null — reserved for the NLP Complaint Analyzer |
| GET    | `/complaints/my`               | Yes               | complaints the caller raised |
| GET    | `/complaints/worker/:workerId` | worker (self) / admin | complaints against a worker |
| PATCH  | `/complaints/:id/status`       | admin             | `open` / `reviewing` / `resolved` |

## Not yet built (still open)
- Attendance tracking (QR/GPS check-in/out)
- Task assignment
- Salary & leave management
- The three AI modules themselves: sentence-embedding worker matcher, DistilBERT/spaCy complaint analyzer, and the Reliability Score calculation (the underlying tables and placeholder columns are already in place for these)
- Redis caching layer
- The Python FastAPI microservice for AI workloads
- Frontend (React.js)


## AI service (RAG + chatbot + NLP)
```
# 1. backend (this folder)          npm run dev          -> :3000
# 2. AI service                     cd ai-service && npm install && npm run setup:indexes && npm run seed:knowledge && npm run backfill:embeddings && npm run dev   -> :4100
# 3. frontend                       cd sahaai-frontend && npm run dev   -> :5173
```
Set `GROQ_API_KEY` in `ai-service/.env` to enable chat answers. `AI_SERVICE_URL` and `INTERNAL_SERVICE_TOKEN` in the backend `.env` must match the AI service. Sample maids: `npm run seed` (password: `SEED_MAID_PASSWORD` in `.env`). See `ai-service/README.md`.
