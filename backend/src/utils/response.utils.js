// ─── Success Response ─────────────────────────────────────────────────────────
export const sendSuccess = (res, statusCode = 200, message, data = {}) => {
  return res.status(statusCode).json({
    success: true,
    message,
    ...data,
  });
};

// ─── Error Response ───────────────────────────────────────────────────────────
export const sendError = (res, statusCode = 500, message, errors = null) => {
  const response = { success: false, message };
  if (errors) response.errors = errors;
  return res.status(statusCode).json(response);
};

// ─── Async Handler Wrapper ────────────────────────────────────────────────────
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

// ─── Safe String Trimmer & Shared Validators ─────────────────────────────────
export const str = (v) => (typeof v === "string" ? v.trim() : "");

export const hasLetter = (v) => /[a-zA-Z]/.test(String(v || ""));

export const isValidWebsiteUrl = (v) =>
  /^https?:\/\/[^\s/$.?#]+\.[^\s]*$/i.test(String(v || "").trim());

export const hasMinDigits = (v, min = 7) =>
  (String(v || "").match(/\d/g) || []).length >= min;

const getDateBounds = () => {
  const now = new Date();
  return {
    todayStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)),
    todayEnd:   new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)),
    minPast:    new Date("2000-01-01T00:00:00.000Z"),
    maxFuture:  new Date(Date.UTC(now.getUTCFullYear() + 5, now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999)),
  };
};

// ─── Follow-up Date Validator ────────────────────────────────────────────────
export const validateFollowUpDate = (followUpDate) => {
  if (followUpDate === undefined || followUpDate === null || followUpDate === "") return null;
  const { todayStart, maxFuture } = getDateBounds();
  const d = new Date(followUpDate);
  if (Number.isNaN(d.getTime())) return "Follow-up date is not a valid date.";
  if (d < todayStart)            return "Follow-up date cannot be in the past.";
  if (d > maxFuture)             return "Follow-up date cannot be more than 5 years in the future.";
  return null;
};

// ─── Interaction Date Validator ──────────────────────────────────────────────
export const validateInteractionDates = ({ interactionDate, nextInteractionDate } = {}) => {
  const { todayStart, todayEnd, minPast, maxFuture } = getDateBounds();

  if (interactionDate !== undefined && interactionDate !== null && interactionDate !== "") {
    const d = new Date(interactionDate);
    if (Number.isNaN(d.getTime())) return "Interaction date is not a valid date.";
    if (d < minPast)               return "Interaction date cannot be before 2000-01-01.";
    if (d > todayEnd)              return "Interaction date cannot be in the future.";
  }

  if (nextInteractionDate !== undefined && nextInteractionDate !== null && nextInteractionDate !== "") {
    const n = new Date(nextInteractionDate);
    if (Number.isNaN(n.getTime())) return "Planned next interaction date is not a valid date.";
    if (n < todayStart)            return "Planned next interaction date cannot be in the past.";
    if (n > maxFuture)             return "Planned next interaction date cannot be more than 5 years in the future.";
  }

  return null;
};
