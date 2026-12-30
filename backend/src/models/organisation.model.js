// models/organisation.model.js
import mongoose from "mongoose";
import validator from "validator";

const letterRule = (label) => ({
  validator: (v) => /[a-zA-Z]/.test(String(v || "")),
  message: `${label} must contain letters`,
});

// ── Contact sub-schema ────────────────────────────────────────────────────────
const contactSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, "Contact name is required"],
    trim: true,
    validate: letterRule("Contact name"),
  },
  designation: {
    type: String,
    required: [true, "Designation is required"],
    trim: true,
    validate: letterRule("Designation"),
  },
  contactNumber: {
    type: String,
    required: [true, "Contact number is required"],
    trim: true,
    validate: {
      validator: (v) => /^[+\d\s\-()]{7,20}$/.test(v) && (v.match(/\d/g) || []).length >= 7,
      message: "Please provide a valid contact number with at least 7 digits",
    },
  },
  email: {
    type: String,
    required: [true, "Email is required"],
    lowercase: true,
    trim: true,
    validate: [validator.isEmail, "Please provide a valid email address"],
  },
});

// ── Interaction sub-schema ────────────────────────────────────────────────────
const interactionSchema = new mongoose.Schema(
  {
    interactionBy: {
      type: String,
      required: [true, "Interaction by is required"],
      trim: true,
      validate: letterRule("Interaction by"),
    },
    interactedWith: {
      type: String,
      required: [true, "Interacted with is required"],
      trim: true,
      validate: letterRule("Interacted with"),
    },
    interactionDate: {
      type: Date,
      required: [true, "Interaction date is required"],
    },
    notes: {
      type: String,
      trim: true,
    },
    nextInteractionDate: {
      type: Date,
    },
    // Notes specific to the next planned interaction
    nextNotes: {
      type: String,
      trim: true,
    },
    interactionMode: {
      type: String,
      required: [true, "Interaction mode is required"],
      enum: {
        values: ["Email", "Phone", "WhatsApp", "Visit"],
        message: "Invalid interaction mode: {VALUE}",
      },
    },
    // FIX: interactionStatus field added — was missing, causing silent data loss
    interactionStatus: {
      type: String,
      enum: {
        values: ["Pending", "Progressive", "Active", "Inactive", "Initiated"],
        message: "Invalid interaction status: {VALUE}",
      },
      default: "Initiated",
    },
    ninAin: {
      type: String,
      trim: true,
    },
  },
  { timestamps: true }
);

// ── Main schema ───────────────────────────────────────────────────────────────
const organisationSchema = new mongoose.Schema(
  {
    centreType: {
      type: String,
      required: [true, "Centre type is required"],
      enum: {
        values: ["School", "College", "NGO", "Corporate", "Online", "Community Centre"],
        message: "Invalid centre type: {VALUE}",
      },
    },
    centreName: {
      type: String,
      required: [true, "Centre name is required"],
      trim: true,
      minlength: [3, "Name must be at least 3 characters"],
      maxlength: [200, "Name cannot exceed 200 characters"],
      validate: letterRule("Centre name"),
    },
    website: {
      type: String,
      trim: true,
      validate: {
        validator: (v) => !v || /^https?:\/\/[^\s/$.?#]+\.[^\s]*$/i.test(v),
        message: "Website must be a valid URL starting with http:// or https://",
      },
    },
    state: {
      type: String,
      required: [true, "State is required"],
      trim: true,
      validate: letterRule("State"),
    },
    district: {
      type: String,
      required: [true, "District is required"],
      trim: true,
      validate: letterRule("District"),
    },
    city: {
      type: String,
      required: [true, "City is required"],
      trim: true,
      validate: letterRule("City"),
    },
    pincode: {
      type: String,
      required: [true, "Pincode is required"],
      trim: true,
      validate: {
        validator: (v) => /^\d{6}$/.test(v),
        message: "Pincode must be a 6-digit number",
      },
    },
    address: {
      type: String,
      required: [true, "Address is required"],
      trim: true,
    },
    contacts: {
      type: [contactSchema],
      validate: [
        {
          validator: (v) => Array.isArray(v) && v.length > 0,
          message: "At least one contact person is required",
        },
        {
          validator: (v) => Array.isArray(v) && v.length <= 4,
          message: "Maximum 4 contact persons allowed",
        },
        // FIX: intra-contact duplicate email check at model level
        {
          validator: function (v) {
            if (!Array.isArray(v)) return true;
            const emails = v.map((c) => (c.email || "").toLowerCase().trim());
            return emails.length === new Set(emails).size;
          },
          message: "Duplicate email addresses found in contacts",
        },
      ],
    },

    interactions: {
      type: [interactionSchema],
      default: [],
      validate: [
        {
          validator: (v) => Array.isArray(v) && v.length > 0,
          message: "At least one interaction entry is required",
        },
      ],
    },

    onboardedBy: {
      type: String,
      required: [true, "Onboarded by is required"],
      trim: true,
      validate: letterRule("Onboarded by"),
    },
    ninAin: {
      type: String,
      trim: true,
    },
    registeredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // ── Data completion status ─────────────────────────────────────────────────
    status: {
      type: String,
      enum: {
        values: ["Basic", "Partial", "Complete"],
        message: "Invalid status: {VALUE}. Must be Basic, Partial, or Complete",
      },
      default: "Basic",
    },
  },
  { timestamps: true, collection: "organisations" }
);

// ── Virtual: latest interaction (backward compat) ─────────────────────────────
organisationSchema.virtual("interaction").get(function () {
  if (!this.interactions || this.interactions.length === 0) return null;
  return this.interactions[this.interactions.length - 1];
});

organisationSchema.set("toObject", { virtuals: true });
organisationSchema.set("toJSON",   { virtuals: true });

// ── Shared normalise helper ───────────────────────────────────────────────────
function normaliseData(data) {
  if (!data) return;
  if (data.pincode) {
    data.pincode = String(data.pincode)
      .trim()
      .replace(/\.0+$/, "")
      .replace(/\D/g, "")
      .slice(0, 6);
  }
  if (data.website !== undefined) {
    const w = String(data.website || "").trim();
    if (!w || w.toUpperCase() === "NA") {
      data.website = "";
    } else if (!/^https?:\/\//i.test(w)) {
      data.website = `https://${w}`;
    } else {
      data.website = w;
    }
  }
  // Migrate legacy Active/Inactive to new schema
  if (data.status === "Active")   data.status = "Complete";
  if (data.status === "Inactive") data.status = "Basic";
}

organisationSchema.pre("save", async function () {
  normaliseData(this);
});
organisationSchema.pre("findOneAndUpdate", async function () {
  const update = this.getUpdate();
  normaliseData(update?.$set || update);
});
organisationSchema.pre("updateOne", async function () {
  const update = this.getUpdate();
  normaliseData(update?.$set || update);
});

// ── Indexes ───────────────────────────────────────────────────────────────────
// Performance index on centreName+pincode (case-insensitive via collation strength 2).
// Uniqueness is enforced at the APPLICATION level in createOrganisation and
// bulkCreateOrganisations, which allows authorised forceInsert overrides.
// MIGRATION: run in Atlas shell before deploying:
//   db.organisations.dropIndex("centreName_1_pincode_1")
// Mongoose will recreate it as a non-unique index on next server start.
organisationSchema.index(
  { centreName: 1, pincode: 1 },
  { collation: { locale: "en", strength: 2 } }
);
organisationSchema.index({ centreName: "text", city: "text", district: "text" });
organisationSchema.index({ centreType: 1 });
organisationSchema.index({ state: 1 });
organisationSchema.index({ district: 1 });
organisationSchema.index({ pincode: 1 });
organisationSchema.index({ state: 1, district: 1, centreType: 1 });
organisationSchema.index({ "interactions.interactionDate": 1 });
organisationSchema.index({ "interactions.nextInteractionDate": 1 });
organisationSchema.index({ ninAin: 1 }, { sparse: true });

const Organisation = mongoose.model("Organisation", organisationSchema);
export default Organisation;