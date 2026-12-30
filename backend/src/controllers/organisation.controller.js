// controllers/organisation.controller.js
import Volunteer from "../models/volunteer.model.js";
import Organisation from "../models/organisation.model.js";
import {
  asyncHandler,
  sendSuccess,
  sendError,
  str,
  isValidWebsiteUrl,
  validateInteractionDates,
  validateFollowUpDate,
} from "../utils/response.utils.js";
import {
  getHiddenFields,
  stripHiddenFields,
  verifyOwnRecord,
  canAccessVolunteer,
  canAccessOrg,
  intersectDateFilter,
} from "../middleware/permission.middleware.js";

const BULK_LIMIT = 500;

const VALID_MODES = ["Email", "Phone", "WhatsApp", "Visit"];

const SORT_WHITELIST = new Set([
  "name", "email", "city", "district", "state",
  "status", "follow_up_date", "createdAt", "updatedAt",
]);

const buildSort = (sortField = "createdAt", sortDir = "desc") => {
  const field = SORT_WHITELIST.has(sortField) ? sortField : "createdAt";
  return { [field]: sortDir === "asc" ? 1 : -1, _id: 1 };
};

const handleDuplicateKey = (err) => {
  const field  = Object.keys(err.keyPattern || {})[0];
  const labels = { email: "Email address", phone: "Phone number" };
  return `${labels[field] || field} is already registered.`;
};

const bulkInsert = async (Model, records) => {
  try {
    const result = await Model.insertMany(records, { ordered: false });
    return { inserted: result.length, failed: 0, errors: [] };
  } catch (err) {
    if (err.name === "MongoBulkWriteError" || err.name === "BulkWriteError" || Array.isArray(err.writeErrors)) {
      const inserted = err.insertedCount ?? err.result?.insertedCount ?? err.result?.nInserted ?? 0;
      const errors = (err.writeErrors || []).map((e) => ({
        index: e.index,
        message: String(e.errmsg || e.message || "Insert failed").slice(0, 120),
      }));
      return { inserted, failed: records.length - inserted, errors };
    }
    throw err;
  }
};

// ── POST /organisations/volunteers ────────────────────────────────────────────
export const createVolunteer = asyncHandler(async (req, res) => {
  const {
    name, phone, email, website,
    address, city, district, state, area_of_interest,
    remarks, status, follow_up_date,
  } = req.body;

  if (!name || !phone || !email || !city || !district || !state || !area_of_interest)
    return sendError(res, 422, "Missing required fields: name, phone, email, city, district, state, area_of_interest.");

  const followUpErr = validateFollowUpDate(follow_up_date);
  if (followUpErr) return sendError(res, 422, followUpErr);

  const cleanWebsite = str(website);
  if (cleanWebsite && cleanWebsite.toUpperCase() !== "NA" && !isValidWebsiteUrl(cleanWebsite)) {
    return sendError(res, 422, "Website must be a valid URL starting with http:// or https://");
  }

  try {
    const volunteer = await Volunteer.create({
      name:             name.trim(),
      volunteer_type:   "Individual Volunteer",
      phone:            phone.trim(),
      email:            email.toLowerCase().trim(),
      website:          website?.trim() || "NA",
      address:          address?.trim() || null,
      city:             city.trim(),
      district:         district.trim(),
      state:            state.trim(),
      area_of_interest,
      remarks:          remarks?.trim() || null,
      status:           status || "Active",
      follow_up_date:   follow_up_date || null,
      registered_by:    req.user._id,
    });
    const hidden = getHiddenFields(req);
    const safeVolunteer = stripHiddenFields(volunteer.toObject(), hidden);
    return sendSuccess(res, 201, "Volunteer registered successfully.", { volunteer: safeVolunteer });
  } catch (err) {
    if (err.code === 11000)             return sendError(res, 409, handleDuplicateKey(err));
    if (err.name === "ValidationError") return sendError(res, 422, Object.values(err.errors).map((e) => e.message).join(" | "));
    throw err;
  }
});

// ── POST /organisations/volunteers/bulk ───────────────────────────────────────
export const bulkCreateVolunteers = asyncHandler(async (req, res) => {
  const { records } = req.body;

  if (!Array.isArray(records) || records.length === 0)
    return sendError(res, 422, "Request body must contain a non-empty records array.");
  if (records.length > BULK_LIMIT)
    return sendError(res, 422, `Batch size exceeds the maximum limit of ${BULK_LIMIT} records.`);

  const s = (v) => (typeof v === "string" ? v.trim() : "");
  const sanitised = records.map((r) => {
    const row = r && typeof r === "object" ? r : {};
    return {
      name:             s(row.name),
      volunteer_type:   "Individual Volunteer",
      phone:            s(row.phone),
      email:            s(row.email).toLowerCase(),
      website:          s(row.website) || "NA",
      address:          s(row.address) || null,
      city:             s(row.city),
      district:         s(row.district),
      state:            s(row.state),
      area_of_interest: row.area_of_interest,
      remarks:          s(row.remarks) || null,
      status:           row.status || "Active",
      follow_up_date:   row.follow_up_date || null,
      registered_by:    req.user._id,
    };
  });

  const { inserted, failed, errors } = await bulkInsert(Volunteer, sanitised);
  return sendSuccess(res, 201, "Bulk import completed.", {
    inserted,
    failed,
    total: records.length,
    errors,
  });
});

// ── GET /organisations/volunteers ─────────────────────────────────────────────
export const getAllVolunteers = asyncHandler(async (req, res) => {
  const {
    page = 1, limit = 12,
    search, sortField, sortDir,
    dateFrom, dateTo,
    status, state, district, area_of_interest,
  } = req.query;

  const dataScope = req._dataScope || {};
  const dateScope = req._dateScope || {};

  const dateFilter = intersectDateFilter(dateScope, dateFrom, dateTo);

  let query = { ...dateFilter };

  if (dataScope.$or) {
    query._ownerScope = dataScope.$or;
  }

  let searchOr = null;
  if (typeof search === "string" && search.trim()) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = { $regex: escaped, $options: "i" };
    searchOr = [
      { name:             regex },
      { email:            regex },
      { phone:            regex },
      { city:             regex },
      { district:         regex },
      { state:            regex },
      { area_of_interest: regex },
      { remarks:          regex },
      { address:          regex },
    ];
  }

  if (query._ownerScope && searchOr) {
    query.$and = [
      { $or: query._ownerScope },
      { $or: searchOr },
    ];
    delete query._ownerScope;
  } else if (query._ownerScope) {
    query.$or = query._ownerScope;
    delete query._ownerScope;
  } else if (searchOr) {
    query.$or = searchOr;
  }

  if (status)           query.status           = status;
  if (state)            query.state            = state;
  if (district)         query.district         = district;
  if (area_of_interest) query.area_of_interest = area_of_interest;

  const safePage  = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 12));
  const skip      = (safePage - 1) * safeLimit;
  const [volunteers, total] = await Promise.all([
    Volunteer.find(query)
      .sort(buildSort(sortField, sortDir))
      .skip(skip)
      .limit(safeLimit)
      .lean(),
    Volunteer.countDocuments(query),
  ]);

  const hidden = getHiddenFields(req);
  const safeVolunteers = stripHiddenFields(volunteers, hidden);

  return sendSuccess(res, 200, "Volunteers retrieved successfully.", {
    volunteers: safeVolunteers,
    total,
    page:  safePage,
    pages: Math.ceil(total / safeLimit),
  });
});

// ── GET /organisations/volunteers/:id ─────────────────────────────────────────
export const getVolunteerById = asyncHandler(async (req, res) => {
  const volunteer = await Volunteer.findById(req.params.id)
    .populate("registered_by", "fullName");
  if (!volunteer || !canAccessVolunteer(req.user, volunteer)) return sendError(res, 404, "Volunteer not found.");

  const hidden = getHiddenFields(req);
  const safeVolunteer = stripHiddenFields(volunteer.toObject(), hidden);

  return sendSuccess(res, 200, "Volunteer retrieved successfully.", { volunteer: safeVolunteer });
});

// ── PUT /organisations/volunteers/:id ─────────────────────────────────────────
export const updateVolunteer = asyncHandler(async (req, res) => {
  const existing = await Volunteer.findById(req.params.id);
  if (!existing || !canAccessVolunteer(req.user, existing)) {
    return sendError(res, 404, "Volunteer not found.");
  }

  const allowed = [
    "name", "phone", "email", "website", "address",
    "city", "district", "state", "area_of_interest",
    "remarks", "status", "follow_up_date",
  ];
  const hidden = getHiddenFields(req);
  const updates = {};
  allowed.forEach((f) => {
    if (req.body[f] === undefined) return;
    if (hidden.includes(f)) return;
    updates[f] = req.body[f];
  });

  const followUpErr = validateFollowUpDate(updates.follow_up_date);
  if (followUpErr) return sendError(res, 422, followUpErr);

  if (updates.website !== undefined) {
    const cleanWeb = str(updates.website);
    if (!cleanWeb || cleanWeb.toUpperCase() === "NA") {
      updates.website = "NA";
    } else if (!isValidWebsiteUrl(cleanWeb)) {
      return sendError(res, 422, "Website must be a valid URL starting with http:// or https://");
    } else {
      updates.website = cleanWeb;
    }
  }

  try {
    const volunteer = await Volunteer.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true, context: "query" }
    );
    if (!volunteer) return sendError(res, 404, "Volunteer not found.");
    const safeVolunteer = stripHiddenFields(volunteer.toObject(), hidden);
    return sendSuccess(res, 200, "Volunteer updated successfully.", { volunteer: safeVolunteer });
  } catch (err) {
    if (err.code === 11000)             return sendError(res, 409, handleDuplicateKey(err));
    if (err.name === "ValidationError") return sendError(res, 422, Object.values(err.errors).map((e) => e.message).join(" | "));
    throw err;
  }
});

// ── DELETE /organisations/volunteers/:id ──────────────────────────────────────
export const deleteVolunteer = asyncHandler(async (req, res) => {
  const existing = await Volunteer.findById(req.params.id);
  if (!existing || !canAccessVolunteer(req.user, existing)) {
    return sendError(res, 404, "Volunteer not found.");
  }

  const volunteer = await Volunteer.findByIdAndDelete(req.params.id);
  if (!volunteer) return sendError(res, 404, "Volunteer not found.");
  return sendSuccess(res, 200, "Volunteer deleted successfully.");
});

// ── GET /organisations/upcoming-interactions ──────────────────────────────────
// FIX: startOfToday use karo taaki date-only records (00:00 UTC) bhi include hon
export const getUpcomingInteractions = asyncHandler(async (req, res) => {
  const now = new Date();

  // Use UTC midnight so date-only values (stored as 00:00 UTC) are always included.
  // Local midnight (setHours 0,0,0,0) in IST = 18:30 UTC the day before, causing
  // yesterday's interactions to appear in today's window.
  const startOfToday = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()
  ));

  // 48-hour forward window from NOW (not from midnight) so urgency labels are accurate
  const in48h = new Date(now.getTime() + 48 * 60 * 60 * 1000);

  const query = {
    "interactions.nextInteractionDate": {
      $gte: startOfToday, // ← fix: now ki jagah startOfToday
      $lte: in48h,
    },
  };

  // data_entry: sirf apne records
  if (req.user.role === "data_entry") {
    query.registeredBy = req.user._id;
  }

  // partial_admin: allowed centreTypes ke hisaab se filter
  if (req.user.role === "partial_admin") {
    const mods = req.user.permissions?.allowedModules ?? [];
    const CENTRE_TYPES = ["School", "College", "NGO", "Corporate", "Online", "Community Centre"];
    const ctMods = mods.filter((m) => CENTRE_TYPES.includes(m));
    if (ctMods.length > 0 && !mods.includes("organisation")) {
      query.centreType = { $in: ctMods };
    }
  }

  if (req._dateScope?.createdAt) {
    query.createdAt = req._dateScope.createdAt;
  }

  const orgs = await Organisation.find(query)
    .select("centreName centreType interactions")
    .lean({ virtuals: false });

  // Only use the LAST interaction per org for nextInteractionDate.
  // Iterating all entries caused stale planned-dates from old interactions to
  // appear in notifications even after new interactions were added on top.
  const interactions = [];

  for (const org of orgs) {
    const entries = org.interactions || [];
    if (entries.length === 0) continue;

    const lastIdx = entries.length - 1;
    const last    = entries[lastIdx];

    if (!last.nextInteractionDate) continue;
    const d = new Date(last.nextInteractionDate);
    if (d < startOfToday || d > in48h) continue;

    interactions.push({
      _id:                 org._id,
      centreName:          org.centreName,
      centreType:          org.centreType,
      interactionIndex:    lastIdx,
      interactionMode:     last.interactionMode,
      interactionStatus:   last.interactionStatus,
      interactedWith:      last.interactedWith,
      interactionBy:       last.interactionBy,
      notes:               last.notes,
      nextNotes:           last.nextNotes,
      nextInteractionDate: last.nextInteractionDate,
      interactionDate:     last.interactionDate,
    });
  }

  // nextInteractionDate ascending sort (sabse urgent pehle)
  interactions.sort((a, b) => new Date(a.nextInteractionDate) - new Date(b.nextInteractionDate));

  return sendSuccess(res, 200, "Upcoming interactions retrieved successfully.", {
    interactions,
    total: interactions.length,
  });
});

// ── POST /organisations/:id/interactions/cancel ───────────────────────────────
export const cancelNextInteraction = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { interactionIndex } = req.body;

  if (interactionIndex === undefined || interactionIndex === null) {
    return sendError(res, 422, "interactionIndex is required.");
  }

  const org = await Organisation.findById(id);
  if (!org || !canAccessOrg(req.user, org)) return sendError(res, 404, "Organisation not found.");

  const entry = org.interactions[interactionIndex];
  if (!entry) return sendError(res, 404, "Interaction entry not found.");

  // nextInteractionDate clear karo — interaction "cancelled"
  org.interactions[interactionIndex].nextInteractionDate = undefined;
  org.markModified("interactions");
  await org.save({ validateBeforeSave: false });

  return sendSuccess(res, 200, "Next interaction date cancelled successfully.");
});

// ── PATCH /organisations/:id/interactions/next ────────────────────────────────
export const rescheduleNextInteraction = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { interactionIndex, nextInteractionDate, interactionMode, nextNotes } = req.body;

  if (interactionIndex === undefined || interactionIndex === null) {
    return sendError(res, 422, "interactionIndex is required.");
  }
  if (!nextInteractionDate) {
    return sendError(res, 422, "nextInteractionDate is required.");
  }
  if (!interactionMode || !VALID_MODES.includes(interactionMode)) {
    return sendError(res, 422, `interactionMode must be one of: ${VALID_MODES.join(", ")}.`);
  }

  const dateErr = validateInteractionDates({ nextInteractionDate });
  if (dateErr) return sendError(res, 422, dateErr);

  const parsedDate = new Date(nextInteractionDate);

  const org = await Organisation.findById(id);
  if (!org || !canAccessOrg(req.user, org)) return sendError(res, 404, "Organisation not found.");

  const entry = org.interactions[interactionIndex];
  if (!entry) return sendError(res, 404, "Interaction entry not found.");

  // Same entry ko in-place update karo — koi naya interaction push nahi hota
  entry.nextInteractionDate = parsedDate;
  entry.interactionMode     = interactionMode;
  entry.nextNotes           = nextNotes && String(nextNotes).trim()
    ? String(nextNotes).trim()
    : undefined;

  org.markModified("interactions");

  try {
    await org.save({ validateBeforeSave: false });
  } catch (err) {
    if (err.name === "ValidationError")
      return sendError(res, 422, Object.values(err.errors).map((e) => e.message).join(" | "));
    throw err;
  }

  return sendSuccess(res, 200, "Interaction rescheduled successfully.", {
    interaction: entry,
  });
});
