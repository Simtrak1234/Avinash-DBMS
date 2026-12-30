// middleware/permission.middleware.js
// ─── Role + permission checks for the 3-tier RBAC system ─────────────────────
import { sendError } from "../utils/response.utils.js";

// ─── Role helpers (internal) ──────────────────────────────────────────────────
const isFullAdmin    = (user) => user?.role === "full_admin" || user?.role === "admin";
const isPartialAdmin = (user) => user?.role === "partial_admin";
const isDataEntry    = (user) => user?.role === "data_entry";

// ─── requireRole(...roles) ────────────────────────────────────────────────────
export const requireRole = (...roles) => {
  const normalised = new Set(roles);
  if (normalised.has("admin"))      normalised.add("full_admin");
  if (normalised.has("full_admin")) normalised.add("admin");

  return (req, res, next) => {
    if (!req.user) return sendError(res, 401, "Authentication required.");
    if (!normalised.has(req.user.role)) {
      return sendError(res, 403, "You do not have permission to perform this action.");
    }
    next();
  };
};

// ─── checkModuleAccess(module) ────────────────────────────────────────────────
// "volunteer" and "organisation" are the two top-level modules.
// For organisations, partial_admin may also be scoped to specific centreTypes
// (School, College, NGO, etc.) which are stored in allowedModules.
// This middleware grants access if:
//   - user is full_admin (always pass)
//   - user is data_entry (always pass — scoped by data ownership at query level)
//   - user is partial_admin AND allowedModules contains the module key OR any
//     centreType sub-module (e.g. "School" implies access to "organisation")
export const checkModuleAccess = (module) => (req, res, next) => {
  if (!req.user) return sendError(res, 401, "Authentication required.");

  // Full admin — unrestricted
  if (isFullAdmin(req.user)) return next();

  // Partial admin & data entry — check allowedModules
  if (isPartialAdmin(req.user) || isDataEntry(req.user)) {
    const allowed = req.user.permissions?.allowedModules ?? [];

    // Direct match (e.g. "volunteer" or "organisation")
    if (allowed.includes(module)) return next();

    // centreType sub-modules imply access to "organisation"
    // e.g. if allowedModules = ["School","NGO"], user can access /organisations
    const CENTRE_TYPE_MODULES = ["School", "College", "NGO", "Corporate", "Online", "Community Centre"];
    if (module === "organisation" && allowed.some((m) => CENTRE_TYPE_MODULES.includes(m))) {
      return next();
    }

    return sendError(res, 403, `You do not have access to the '${module}' module.`);
  }

  // role === "user" — no access to data modules
  return sendError(res, 403, "You do not have permission to access this resource.");
};

// ─── requireNotificationAccess ───────────────────────────────────────────────
export const requireNotificationAccess = (req, res, next) => {
  if (!req.user) return sendError(res, 401, "Authentication required.");
  if (isFullAdmin(req.user) || req.user.permissions?.notificationAccess === true) {
    return next();
  }
  return sendError(res, 403, "You do not have access to notifications.");
};

// ─── checkActionAccess(action) ───────────────────────────────────────────────
// action: "view" | "add" | "edit" | "delete"
// full_admin: always passes.
// partial_admin / data_entry: must have the action in allowedActions.
export const checkActionAccess = (action) => (req, res, next) => {
  if (!req.user) return sendError(res, 401, "Authentication required.");

  // Full admin — unrestricted
  if (isFullAdmin(req.user)) return next();

  const allowed = req.user.permissions?.allowedActions ?? [];
  if (!allowed.includes(action)) {
    return sendError(res, 403, `You do not have permission to '${action}' records.`);
  }
  next();
};

// ─── applyDataScope ───────────────────────────────────────────────────────────
// For data_entry: restrict queries to their own records only.
// For others: empty scope (no restriction).
export const applyDataScope = (req, res, next) => {
  if (isDataEntry(req.user)) {
    // volunteer model uses "registered_by", organisation uses "registeredBy"
    // We attach both keys so each controller can pick what it needs
    req._dataScope = {
      $or: [
        { registered_by: req.user._id },
        { registeredBy:  req.user._id },
      ],
    };
  } else {
    req._dataScope = {};
  }
  next();
};

const parseStartDate = (value) => {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
};

const parseEndDate = (value) => {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCHours(23, 59, 59, 999);
  return d;
};

const isWithinDateRange = (recordDate, dateFrom, dateTo) => {
  if (!recordDate) return true;
  const target = new Date(recordDate);
  if (Number.isNaN(target.getTime())) return true;
  const from = parseStartDate(dateFrom);
  const to = parseEndDate(dateTo);
  return (!from || target >= from) && (!to || target <= to);
};

// ─── intersectDateFilter ─────────────────────────────────────────────────────
// Combine a server-enforced dateScope with optional query dateFrom/dateTo so
// user-supplied bounds can only narrow (never widen) a restricted date window.
export const intersectDateFilter = (dateScope = {}, dateFrom = null, dateTo = null) => {
  const scopeRange = dateScope?.createdAt || {};
  const starts = [parseStartDate(scopeRange.$gte), parseStartDate(dateFrom)].filter(Boolean);
  const ends = [parseStartDate(scopeRange.$lte), parseEndDate(dateTo)].filter(Boolean);

  const range = {};
  if (starts.length) range.$gte = new Date(Math.max(...starts.map((d) => d.getTime())));
  if (ends.length) range.$lte = new Date(Math.min(...ends.map((d) => d.getTime())));

  return Object.keys(range).length ? { createdAt: range } : {};
};

// ─── applyDateRangeScope ─────────────────────────────────────────────────────
// For partial_admin with a date restriction window in their permissions.
export const applyDateRangeScope = (req, res, next) => {
  if (isPartialAdmin(req.user)) {
    const { dateFrom, dateTo } = req.user.permissions ?? {};
    const range = {};
    const from = parseStartDate(dateFrom);
    const to = parseEndDate(dateTo);
    if (from) range.$gte = from;
    if (to) range.$lte = to;
    req._dateScope = Object.keys(range).length ? { createdAt: range } : {};
  } else {
    req._dateScope = {};
  }
  next();
};

// ─── stripHiddenFields ───────────────────────────────────────────────────────
// Remove fields from records that the user is not allowed to see.
export const stripHiddenFields = (data, hiddenFields = []) => {
  if (!hiddenFields || hiddenFields.length === 0 || !data) return data;

  const strip = (obj) => {
    if (!obj || typeof obj !== "object") return obj;
    const plain = typeof obj.toObject === "function" ? obj.toObject() : obj;
    const result = { ...plain };
    hiddenFields.forEach((field) => delete result[field]);

    // Strip from nested contacts array
    if (Array.isArray(result.contacts)) {
      result.contacts = result.contacts.map((c) => {
        const contact = typeof c?.toObject === "function" ? c.toObject() : { ...c };
        hiddenFields.forEach((field) => delete contact[field]);
        // contactNumber is the phone alias in contacts
        if (hiddenFields.includes("phone")) delete contact.contactNumber;
        return contact;
      });
    }

    // Strip hidden fields from populated registrant objects if present
    for (const ownerKey of ["registeredBy", "registered_by"]) {
      if (result[ownerKey] && typeof result[ownerKey] === "object" && !result[ownerKey]._bsontype) {
        const owner = { ...result[ownerKey] };
        hiddenFields.forEach((field) => delete owner[field]);
        result[ownerKey] = owner;
      }
    }

    return result;
  };

  return Array.isArray(data) ? data.map(strip) : strip(data);
};

// ─── getHiddenFields ─────────────────────────────────────────────────────────
export const getHiddenFields = (req) => {
  if (isFullAdmin(req.user)) return [];
  return req.user.permissions?.hiddenFields ?? [];
};

// ─── ID helper ───────────────────────────────────────────────────────────────
export const idOf = (v) => String(v?._id ?? v ?? "");

// ─── verifyOwnRecord ─────────────────────────────────────────────────────────
export const verifyOwnRecord = (record, userId) => {
  const ownerId = idOf(record?.registeredBy ?? record?.registered_by);
  const targetId = idOf(userId);
  return Boolean(ownerId && targetId && ownerId === targetId);
};

// ─── Single-record access helpers ───────────────────────────────────────────
export const canAccessOrg = (user, org) => {
  if (!user || !org) return false;
  if (isFullAdmin(user)) return true;

  if (user.role === "data_entry") {
    return verifyOwnRecord(org, user._id);
  }

  if (user.role === "partial_admin") {
    const p = user.permissions || {};
    const mods = p.allowedModules || [];
    const typeOk = mods.includes("organisation") || mods.includes(org.centreType);
    return Boolean(typeOk && isWithinDateRange(org.createdAt, p.dateFrom, p.dateTo));
  }

  return false;
};

export const canAccessVolunteer = (user, volunteer) => {
  if (!user || !volunteer) return false;
  if (isFullAdmin(user)) return true;

  if (user.role === "data_entry") {
    return verifyOwnRecord(volunteer, user._id);
  }

  if (user.role === "partial_admin") {
    const p = user.permissions || {};
    const mods = p.allowedModules || [];
    const modOk = mods.includes("volunteer");
    return Boolean(modOk && isWithinDateRange(volunteer.createdAt, p.dateFrom, p.dateTo));
  }

  return false;
};
