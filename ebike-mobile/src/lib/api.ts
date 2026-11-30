// ============================================================
// DandoEv Mobile — Unified Backend API Client
// Connects React Native app to backend API endpoints
// ============================================================

import { APP_CONFIG } from "./config";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { supabase } from "./supabase";
import { selectUsableAccessToken, TOKEN_STORAGE_KEY } from "./auth-session";

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: any;
  token?: string | null;
  timeout?: number;
}

async function apiRequest<T>(
  endpoint: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;

  // Render can briefly reset a connection while a sleeping instance wakes.
  // Keep each attempt independent so a timed-out controller is never reused.
  const requestTimeout = options.timeout || 25000;

  try {
    const performRequest = async (accessToken?: string | null) => {
      let lastError: unknown;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), requestTimeout);
        try {
          return await fetch(`${APP_CONFIG.apiEndpoint}${cleanEndpoint}`, {
            method: options.method || "GET",
            headers: {
              ...headers,
              ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
            },
            body: options.body ? JSON.stringify(options.body) : undefined,
            signal: controller.signal,
          });
        } catch (error: any) {
          lastError = error;
          const isTransientNetworkError =
            error?.name === "TypeError" || error?.name === "NetworkError";
          if (!isTransientNetworkError || attempt === 1) throw error;
        } finally {
          clearTimeout(timeoutId);
        }
      }
      throw lastError instanceof Error ? lastError : new Error("Network request failed");
    };

    let requestToken = options.token;
    if (requestToken && !requestToken.startsWith("demo-")) {
      const { data } = await supabase.auth.getSession();
      requestToken =
        selectUsableAccessToken(data.session, requestToken) || requestToken;
    }

    let res = await performRequest(requestToken);
    if (
      res.status === 401 &&
      requestToken &&
      !requestToken.startsWith("demo-")
    ) {
      const { data, error } = await supabase.auth.refreshSession();
      const refreshedToken = selectUsableAccessToken(data.session, null);
      if (!error && refreshedToken) {
        await AsyncStorage.setItem(TOKEN_STORAGE_KEY, refreshedToken);
        res = await performRequest(refreshedToken);
      }
    }

    // Render/proxy errors can occasionally return an empty or HTML body. Do not
    // let JSON.parse mask the actual authentication/network error as
    // "Unexpected EOF".
    const responseText = await res.text();
    let data: any = null;
    if (responseText.trim()) {
      try {
        data = JSON.parse(responseText);
      } catch {
        if (!res.ok) {
          throw new Error(
            `Server returned an invalid response (${res.status}). Please try again.`,
          );
        }
        throw new Error(
          "Server returned an invalid response. Please try again.",
        );
      }
    }

    if (!res.ok) {
      const serverMessage = data?.error || data?.message;
      if (res.status === 401)
        throw new Error(
          serverMessage || "Your session has expired. Please sign in again.",
        );
      if (res.status === 429)
        throw new Error(
          serverMessage ||
            "Too many attempts. Please wait a moment and try again.",
        );
      if (res.status >= 500)
        throw new Error(
          serverMessage ||
            "The service is temporarily unavailable. Please try again shortly.",
        );
      throw new Error(
        serverMessage || `Request failed (${res.status}). Please try again.`,
      );
    }

    if (data === null) {
      throw new Error("Server returned an empty response. Please try again.");
    }

    return data as T;
  } catch (err: any) {
    if (err.name === "AbortError") {
      throw new Error("Server connection timed out. Please try again.");
    }
    if (err.name === "TypeError" || err.name === "NetworkError") {
      throw new Error("Unable to reach DandoEv. Check your connection and try again.");
    }
    throw err;
  }
}

export const MobileApi = {
  // 1. Auth & Session
  async signIn(credentials: { identifier?: string; email?: string; password: string }) {
    return apiRequest<{
      success: boolean;
      accessToken?: string;
      token?: string;
      user?: any;
      session?: any;
      error?: string;
    }>("/auth/signin", {
      method: "POST",
      body: credentials,
      timeout: 30000,
    });
  },

  async signUp(userData: {
    firstName: string;
    lastName: string;
    email?: string;
    phone?: string;
    password: string;
  }) {
    return apiRequest<{
      success: boolean;
      accessToken?: string;
      token?: string;
      user?: any;
      session?: any;
      error?: string;
    }>("/auth/signup", {
      method: "POST",
      body: userData,
      timeout: 30000,
    });
  },

  async getProfile(token: string) {
    return apiRequest<{ success: boolean; data: any }>("/auth/me", { token, timeout: 60000 });
  },

  async getMyVehicles(token: string) {
    return apiRequest<{ data: any[] }>('/vehicles/mine', { token });
  },

  async reportBikeFault(assetId: string, data: { title: string; description: string }, token: string) {
    return apiRequest<{ data: { id: string; status: string; createdAt: string } }>(`/vehicles/${assetId}/faults`, { method: 'POST', body: data, token });
  },

  async sendPhoneOtp(phone: string, purpose: 'signup' | 'login' = 'signup') {
    return apiRequest<{ success: boolean; message?: string }>('/auth/phone/send', { method: 'POST', body: { phone, purpose }, timeout: 30000 });
  },

  async verifyPhoneOtp(phone: string, pin: string, purpose: 'signup' | 'login' = 'signup') {
    return apiRequest<{ success: boolean; phone: string }>('/auth/phone/verify', { method: 'POST', body: { phone, pin, purpose }, timeout: 30000 });
  },

  async getNotifications(token: string) {
    return apiRequest<{ success: boolean; data: any[]; unreadCount?: number }>("/notifications", {
      token,
    });
  },

  async markNotificationsRead(token: string, id?: string) {
    return apiRequest<{ success: boolean; unreadCount?: number }>("/notifications", {
      method: "PATCH",
      token,
      body: id ? { id } : { all: true },
    });
  },

  async deleteNotification(token: string, id?: string) {
    return apiRequest<{ success: boolean }>("/notifications", {
      method: "DELETE",
      token,
      body: id ? { id } : { all: true },
    });
  },

  // 2. Bikes & Marketplace
  async getBikes() {
    // Render can take a little longer to wake after inactivity. Keep the
    // catalog request patient so the app does not turn a cold start into an
    // empty shop screen.
    return apiRequest<{ success: boolean; data: any[] }>("/bikes", {
      timeout: 60000,
    });
  },

  async getBikeById(id: string) {
    return apiRequest<{ success: boolean; data: any }>(`/bikes/${id}`);
  },

  async getBnplParameters() {
    return apiRequest<{ success: boolean; data: { monthlyInterestPercent: number; maxTenureMonths: number } }>("/bnpl/parameters");
  },

  // 3. Mono Open Banking & KYC
  async verifyMonoKyc(
    data: string | { bvn: string; nin: string; dateOfBirth?: string },
    token: string,
  ) {
    return apiRequest<{ success: boolean; message: string; data: any }>(
      "/kyc/mono",
      {
        method: "POST",
        body:
          typeof data === "string"
            ? { code: data }
            : { action: "verify_kyc", ...data },
        token,
        timeout: 60000,
      },
    );
  },
  async submitIdentityForReview(data: { bvn: string; nin: string }, token: string) {
    return apiRequest<{ success: boolean; data: { status: string } }>("/kyc/mono", {
      method: "POST", body: { action: "submit_identity_for_review", ...data }, token,
    });
  },
  async verifyMonoBankAccount(data: { accountNumber: string; bankName: string; bankCode?: string; firstName?: string; lastName?: string }, token: string) {
    return apiRequest<{ success: boolean; message: string; data: any }>("/kyc/mono", {
      method: "POST",
      body: { action: "lookup_account", ...data },
      token,
      timeout: 60000,
    });
  },
  async getMonoSupportedBanks(token: string) {
    return apiRequest<{ success: boolean; data: Array<{ name: string; bankCode: string; nipCode: string }> }>("/kyc/mono", {
      method: "POST", body: { action: "list_banks" }, token, timeout: 60000,
    });
  },
  async uploadDocument(file: { uri: string; name: string; mimeType?: string }, token: string, folder: 'bnpl-earning-dashboards' | 'bnpl-work-ids' = 'bnpl-earning-dashboards') {
    const form = new FormData();
    const safeName = file.name || file.uri.split(/[\\/]/).pop() || "document";
    if (!file.uri) throw new Error("Could not read the selected document");
    const blobResponse = await fetch(file.uri);
    if (!blobResponse.ok) throw new Error("Could not read the selected document");
    const blob = await blobResponse.blob();
    const uploadType = file.mimeType || blob.type || "application/octet-stream";
    const typedBlob = blob.type === uploadType ? blob : blob.slice(0, blob.size, uploadType);
    // Expo SDK 58 / React Native rejects the legacy { uri, name, type }
    // FormData object with "unsupported formdatapart implementation".
    form.append("file", typedBlob, safeName);
    form.append("folder", folder);
    const response = await fetch(`${APP_CONFIG.apiEndpoint}/upload`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Document upload failed");
    return payload as { success: boolean; data: { url: string } };
  },
  async uploadProofOfAddress(file: { uri: string; name: string; mimeType?: string }, token: string) {
    const form = new FormData();
    const safeName = file.name || file.uri.split(/[\\/]/).pop() || "proof-of-address";
    const lowerName = safeName.toLowerCase();
    const inferredType = lowerName.endsWith(".pdf")
      ? "application/pdf"
      : lowerName.endsWith(".png")
        ? "image/png"
        : lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")
          ? "image/jpeg"
          : undefined;
    const rawType = file.mimeType?.toLowerCase().split(";")[0];
    const normalizedType = rawType === "image/jpg" ? "image/jpeg" : rawType === "application/octet-stream" ? inferredType : rawType;
    const uploadType = normalizedType || inferredType || "application/octet-stream";
    if (!file.uri) throw new Error("Could not read the selected proof-of-address file");
    const blobResponse = await fetch(file.uri);
    if (!blobResponse.ok) throw new Error("Could not read the selected proof-of-address file");
    const blob = await blobResponse.blob();
    // Use a Blob multipart part on every platform. Expo SDK 58 / React
    // Native's fetch rejects the legacy { uri, name, type } object with
    // "unsupported formdatapart implementation". The third argument keeps
    // the original filename so the API can validate and store the document.
    const typedBlob = blob.type === uploadType ? blob : blob.slice(0, blob.size, uploadType);
    form.append("file", typedBlob, safeName);
    const response = await fetch(`${APP_CONFIG.apiEndpoint}/kyc/upload`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Proof of address upload failed");
    if (!payload?.data?.url && !payload?.data?.fileUrl) throw new Error("Proof of address was not saved. Please try again.");
    return { ...payload, data: { ...payload.data, url: payload.data.url || payload.data.fileUrl } } as { success: boolean; data: any };
  },
  async initiateMonoProve(redirectUrl: string, token: string, phone?: string) {
    return apiRequest<{
      success: boolean;
      data: { url: string; reference: string };
    }>("/kyc/prove/initiate", { method: "POST", body: { redirectUrl, ...(phone ? { phone } : {}) }, token });
  },
  async verifyMonoProveStatus(token: string) {
    return apiRequest<{
      success: boolean;
      verified: boolean;
      status?: string;
      message?: string;
      data?: any;
    }>("/kyc/prove/verify", { method: "POST", token, timeout: 60000 });
  },
  async initiateMonoConnect(redirectUrl: string, token: string) {
    return apiRequest<{
      success: boolean;
      data: { url?: string; mono_url?: string; reference: string };
    }>("/kyc/connect/initiate", {
      method: "POST",
      body: { redirectUrl },
      token,
    });
  },
  async completeMonoFinancial(
    code: string,
    token: string,
    options: {
      tenureMonths: number;
      deductionFrequency: string;
      proposedMonthlyRepayment: number;
      accountNumber: string;
      bankName: string;
    },
  ) {
    return apiRequest<{ success: boolean; data: any }>("/kyc/mono", {
      method: "POST",
      body: { code, setupMandate: false, ...options },
      token,
      timeout: 60000,
    });
  },
  async getMonoFinancial(token: string) {
    return apiRequest<{ success: boolean; data: { monoAccountId?: string | null; source?: string; underwritingDecision?: string; statementMonthsAnalysed?: number; verifiedMonthlyInflow?: number; updatedAt?: string; decisionReasons?: string[]; connectedAccountLast4?: string | null; bankName?: string | null; accountName?: string | null; pendingReference?: string | null } }>(
      "/kyc/mono", { token },
    );
  },
  async completeMonoLinkedAccount(reference: string, token: string, options: { accountNumber: string; bankName: string; tenureMonths: number; deductionFrequency: string; proposedMonthlyRepayment: number }) {
    return apiRequest<{ success: boolean; pending?: boolean; message?: string; data?: { accountDetails?: { accountName: string; bankName: string } } }>(
      "/kyc/mono", { method: "POST", body: { action: "complete_linked", reference, setupMandate: false, ...options }, token, timeout: 60000 },
    );
  },

  // 4. BNPL Loans & Repayments
  async applyForLoan(loanData: any, token: string, idempotencyKey?: string) {
    return apiRequest<{ success: boolean; loanId: string; message: string; data?: { mandate?: { authorizationUrl?: string; status?: string }; guarantorInvites?: string[] } }>(
      "/loans",
      {
        method: "POST",
        body: loanData,
        token,
        headers: idempotencyKey
          ? { "Idempotency-Key": idempotencyKey }
          : undefined,
      },
    );
  },

  async getMonoMandate(loanId: string, token: string) {
    return apiRequest<{ success: boolean; data: { status: string; readyToDebit: boolean; authorizationUrl?: string | null } }>(
      `/payments/mono/mandate?loanId=${encodeURIComponent(loanId)}`,
      { token },
    );
  },

  async authorizeMonoMandate(loanId: string, token: string) {
    return apiRequest<{ success: boolean; data: { authorizationUrl?: string; status: string } }>("/payments/mono/mandate", { method: "POST", body: { loanId }, token, timeout: 60000 });
  },

  async getMyLoans(token: string) {
    return apiRequest<{ success: boolean; data: any[] }>("/loans", { token });
  },

  async cancelLoan(loanId: string, token: string) {
    return apiRequest<{ success: boolean; message: string }>(`/loans/${encodeURIComponent(loanId)}`, { method: "DELETE", token });
  },

  async getRepaymentSchedule(loanId: string, token: string) {
    return apiRequest<{ success: boolean; data: any[] }>(
      `/loans/${loanId}/repayments`,
      { token },
    );
  },

  // 5. Save-As-You-Ride Micro-Savings & Wallet
  async getWalletBalance(token: string) {
    return apiRequest<{ success: boolean; data: any }>("/wallet", { token });
  },

  async toggleDailySavings(enabled: boolean, amount: number, token: string) {
    return apiRequest<{ success: boolean; message: string }>(
      "/user/dashboard",
      {
        method: "PATCH",
        body: { dailySavingsEnabled: enabled, dailySavingsAmount: amount },
        token,
      },
    );
  },

  // 6. Security & MFA
  async setupMfa(token: string) {
    return apiRequest<{
      success: boolean;
      secret: string;
      qrUri: string;
      backupCodes: string[];
    }>("/auth/mfa/setup", { method: "POST", token });
  },

  async verifyMfa(code: string, secret: string, token: string) {
    return apiRequest<{ success: boolean; message: string }>(
      "/auth/mfa/verify",
      {
        method: "POST",
        body: { code, secret },
        token,
      },
    );
  },

  // 7. NDPR Data Portability & Erasure
  async exportComplianceData(token: string) {
    return apiRequest<{ success: boolean; data: any }>("/user/compliance", {
      token,
    });
  },

  async requestAccountDeletion(
    params: { email?: string; phone?: string; reason?: string },
    token?: string,
  ) {
    return apiRequest<{ success: boolean; message?: string; error?: string }>(
      "/user/delete-account",
      {
        method: "POST",
        body: params,
        token,
      },
    );
  },

  // 8. Outright Orders & Checkout
  async createOrder(orderData: any, token?: string | null) {
    return apiRequest<{
      success: boolean;
      orderId?: string;
      totalAmount?: number;
      data?: any;
    }>("/orders", {
      method: "POST",
      headers: orderData?.idempotencyKey ? { "Idempotency-Key": String(orderData.idempotencyKey) } : undefined,
      body: orderData,
      token,
    });
  },

  async initializePayment(
    paymentData: {
      amount: number;
      orderId: string;
      callbackUrl: string;
      provider?: "mono" | "paystack";
    },
    token: string,
  ) {
    return apiRequest<{
      success: boolean;
      data: {
        authorizationUrl: string;
        reference: string;
        transactionId: string;
        provider: string;
      };
    }>("/payments/initialize", {
      method: "POST",
      body: paymentData,
      token,
    });
  },

  async verifyPayment(reference: string, token: string) {
    return apiRequest<{
      success: boolean;
      data: { status: string; amount: number; reference: string };
    }>(`/payments/verify?reference=${encodeURIComponent(reference)}`, {
      token,
    });
  },

  async getLoanSettlementQuote(loanId: string, token: string) {
    return apiRequest<{
      success: boolean;
      data: {
        amount: number;
        currency: string;
        discount?: number;
        expiresAt?: string;
        loanId?: string;
        walletBalance?: number;
        mandateAvailable?: boolean;
        status?: string;
      };
    }>(`/loans/${loanId}/settlement`, { token });
  },

  async settleLoanEarly(loanId: string, token: string) {
    return apiRequest<{
      success: boolean;
      status: 'completed' | 'pending';
      method: 'wallet' | 'mono_sweep';
      reference: string;
      amount: number;
    }>(`/loans/${loanId}/settlement`, { method: 'POST', token });
  },

  async fundWallet(amount: number, token: string) {
    return apiRequest<{ success: boolean; data: { authorizationUrl: string; reference: string } }>(
      '/payments/initialize',
      { method: 'POST', token, body: { amount, walletTopup: true, provider: 'paystack', callbackUrl: `${APP_CONFIG.apiBaseUrl}/checkout/mobile-return` } },
    );
  },
};
