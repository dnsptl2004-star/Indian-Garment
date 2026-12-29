import mongoose from "mongoose";

const orderSchema = new mongoose.Schema(
  {
    user: {
      name: String,
      email: String,
      phone: String,
    },
    items: [
      {
        product: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
        name: String,
        price: Number,
        img: String,
        size: String,
        fabric: String,
        color: String,
        brand: String,
        quantity: { type: Number, default: 1, min: 1 },
        count: { type: Number, default: 1, min: 1 },
      },
    ],
    shippingAddress: {
      fullName: String,
      phone: String,
      line1: String,
      line2: String,
      city: String,
      state: String,
      pincode: String,
      landmark: String,
      lat: Number,
      lng: Number,
      mapUrl: { type: String, default: "" },
    },
    couponCode: { type: String, default: "" },
    discountAmount: { type: Number, default: 0 },
    paymentMethod: { type: String, default: "cod" },
    paymentStatus: { type: String, default: "pending" },
    paymentReference: { type: String, default: "" },
    returnPolicy: {
      type: String,
      default: "No change-of-mind returns. 2-day exchange for size or fit (tags and bill intact).",
    },
    orderStatus: { type: String, default: "pending" },
    totalAmount: { type: Number, required: true },
    notes: { type: String, default: "" },
  },
  { timestamps: true }
);

orderSchema.index({ "user.email": 1, createdAt: -1 });
orderSchema.index({ createdAt: -1 });
orderSchema.index({ orderStatus: 1, totalAmount: 1 });
orderSchema.index({ paymentStatus: 1 });

export default mongoose.models.Order || mongoose.model("Order", orderSchema);