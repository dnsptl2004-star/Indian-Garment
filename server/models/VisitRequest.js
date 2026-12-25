import mongoose from "mongoose";

const visitRequestSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    mobile: { type: String, required: true, trim: true, maxlength: 15 },
    preferredDate: { type: String, required: true, trim: true, maxlength: 20 },
    preferredTime: { type: String, required: true, trim: true, maxlength: 30 },
    category: {
      type: String,
      required: true,
      enum: [
        "Kurta",
        "Cord Set",
        "Shirt",
        "T-shirts",
        "Men's Track Pants",
        "Men's Shorts",
        "Men's Pyjama",
        "Men's Cargo Pants",
      ],
    },
    productName: { type: String, default: "", trim: true, maxlength: 120 },
    message: { type: String, default: "", trim: true, maxlength: 500 },
    emailSent: { type: Boolean, default: false },
    emailError: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "confirmed", "visited", "cancelled"],
      default: "pending",
    },
  },
  { timestamps: true }
);

visitRequestSchema.index({ createdAt: -1 });
visitRequestSchema.index({ status: 1, createdAt: -1 });

export default mongoose.models.VisitRequest || mongoose.model("VisitRequest", visitRequestSchema);
