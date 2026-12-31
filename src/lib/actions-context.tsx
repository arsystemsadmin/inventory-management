"use client";

import { createContext, useContext } from "react";
import { addStock, createItem, createItems, createItemsBatch, createPiece, removeItem, removeScopePreview, removeStock, restoreItem, saveItemEdit, saveProductEdit, sellCart, sellItem } from "@/app/actions/inventory";
import { addFromCatalog, copyInventory, createStore, finishSetup, listCatalog, listStoreItems, listStores, reopenSetup, setStoreMembers, updateStore } from "@/app/actions/stores";
import { decideApproval, exchangeSale, getSaleChangeData, refundSale, requestSaleExchange, requestVoid, setSaleProof, voidSale } from "@/app/actions/sales";
import { createEmployee, resetEmployeeCode, setEmployeeActive, updateEmployee } from "@/app/actions/employees";
import { clockIn, clockOut, deleteTimeEntry, saveTimeEntry, setOpeningFloat } from "@/app/actions/time";
import { updateMySettings } from "@/app/actions/settings";
import {
  addTerminal, assignPaymentEvent, cancelPaymentRequest, connectProvider, createPaymentRequest, dismissPaymentEvent,
  getPaymentOptions, getPaymentRequest, listTerminals, quickAddTerminal, removeTerminal, updateTerminal,
} from "@/app/actions/payments";
import { getReceiptSettings, issueReceiptFor, receiptsEnabled, saveReceiptSettings, testMorning } from "@/app/actions/receipts";
import { createInvite, revokeInvite } from "@/app/actions/invites";
import { closeDay, getDaySummary } from "@/app/actions/closing";
import { importCardReport } from "@/app/actions/card-import";
import { addTagOption, getTagOptions, removeTagOption, setStoreType } from "@/app/actions/tags";
import { createRackPhoto, deleteRackPhoto, saveRackSpots } from "@/app/actions/racks";
import { safeActions } from "@/lib/safe-call";

/**
 * Default: server actions backed by Supabase. Demo mode swaps in browser
 * implementations. Every action is wrapped so it can never throw into the UI.
 */
const rawServerActions = {
  sellItem, sellCart, createItem, createItems, createItemsBatch, createPiece, saveItemEdit, saveProductEdit, addStock, removeStock, removeItem, removeScopePreview, restoreItem,
  createStore, updateStore, finishSetup, reopenSetup, setStoreMembers, listStores, listStoreItems, copyInventory, listCatalog, addFromCatalog,
  voidSale, requestVoid, decideApproval, setSaleProof,
  getSaleChangeData, exchangeSale, requestSaleExchange, refundSale,
  createEmployee, updateEmployee, setEmployeeActive, resetEmployeeCode,
  clockIn, clockOut, saveTimeEntry, deleteTimeEntry, setOpeningFloat,
  updateMySettings,
  getPaymentOptions, quickAddTerminal, connectProvider, addTerminal, updateTerminal, removeTerminal, listTerminals,
  createPaymentRequest, getPaymentRequest, cancelPaymentRequest, assignPaymentEvent, dismissPaymentEvent,
  getReceiptSettings, saveReceiptSettings, testMorning, issueReceiptFor, receiptsEnabled,
  createInvite, revokeInvite,
  getDaySummary, closeDay,
  importCardReport,
  getTagOptions, addTagOption, removeTagOption, setStoreType,
  createRackPhoto, saveRackSpots, deleteRackPhoto,
};

export type AppActions = typeof rawServerActions;
export const serverActions: AppActions = safeActions(rawServerActions);

const ActionsContext = createContext<AppActions>(serverActions);
export const ActionsProvider = ActionsContext.Provider;
export const useActions = () => useContext(ActionsContext);
