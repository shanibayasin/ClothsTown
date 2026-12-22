import { Schema, Types, models, model } from "mongoose";

export interface LegacyOrderCartItem {
  _id?: Types.ObjectId;
  name?: string;
  price?: number;
  quantity?: number;
}

const LegacyCartItemSchema = new Schema<LegacyOrderCartItem>(
  {
    _id: {
      type: Schema.Types.ObjectId,
    },
    name: String,
    price: Number,
    quantity: Number,
  },
  { _id: false }
);

const OrderSchema = new Schema(
  {
    name: String,
    totalAmount: Number,
    cartItems: {
      type: [LegacyCartItemSchema],
      default: undefined,
    },

    customerName: {
      type: String,
      required: true,
    },

    email: {
      type: String,
      required: true,
    },

    phone: {
      type: String,
      required: true,
    },

    city: {
      type: String,
      required: true,
    },

    postalCode: {
      type: String,
      default: "",
    },

    address: {
      type: String,
      required: true,
    },

    paymentMethod: {
      type: String,
      default: "Cash On Delivery",
    },

    products: [
      {
        productId: String,

        name: String,

        image: String,

        size: String,

        color: String,

        quantity: Number,

        price: Number,
      },
    ],

    total: Number,

    inventoryReserved: {
      type: Boolean,
      default: false,
    },

    status: {
      type: String,
      default: "Pending",
    },
  },
  {
    timestamps: true,
  }
);

export default models.Order ||
  model("Order", OrderSchema);