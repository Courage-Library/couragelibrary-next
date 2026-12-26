# ONBOARD-FIX-1 Part B — Privacy Policy and Terms wording changes (APPROVED wording, interim update)

Status: **wording APPROVED by the owner, 26 Dec 2026**, with the phone change and decisions 1–5 below. This is an
**interim update**; the lawyer's review of the privacy policy (decision 123) stays open.

**Publishing rule (decision 1):** nothing below reaches a legal page until the owner has sent the student notice
e-mail (at the end of this file) **and 7 days have passed**. The code ships the new text behind a publish switch that
starts OFF. The owner turns it on after the 7 days (DEPLOY-BEFORE-ACTIVATE).

**Decision 2:** the 15-day and survey text also needs the deletion switch ON, the way section 1.5 needs the Coins flag.

Source compared: `docs/legal/LEGAL_PAGES_v1.md` at main `bcae3693`. `-` = today's text, `+` = approved text, `…` =
unchanged. **Hindi:** there are no Hindi legal pages today. The HI text is ready for a Hindi version, if the owner
publishes one.

## Phone purpose — one text everywhere (owner, 26 Dec)

EN, used verbatim in the Privacy Policy and in the Settings phone popup:

> Optional. To contact you about your account or a support request, and — only if you turn them on — for reminders
> (e-mail or WhatsApp). Never shown to other students. Not used for marketing. Change or remove it any time in
> Settings.

HI:

> वैकल्पिक। आपके खाते या आपके सहायता अनुरोध के बारे में आपसे संपर्क करने के लिए, और — केवल तभी जब आप इन्हें चालू करें —
> रिमाइंडर (ई-मेल या WhatsApp) के लिए। अन्य छात्रों को कभी नहीं दिखता। मार्केटिंग के लिए उपयोग नहीं होता। Settings में
> इसे कभी भी बदलें या हटाएँ।

**WhatsApp reminders do not exist yet.** When they launch, they need their **own opt-in**, a separate switch that
starts OFF. Adding a phone number is never consent to WhatsApp messages. This is recorded in the backlog
(WHATSAPP-OPT-IN).

---

## 1. Terms of Service

### 1.7 Your content and Courage ID (decision 5)

```diff
-### 1.7 Your content and username
+### 1.7 Your content and Courage ID
 …
-- Every account gets a username. Other users see your username, never your real name or email address.
-- You can change your username once every 30 days. It must not be …
-- We may change a username that breaks these rules.
+- Every account gets a Courage ID (your username). Other users see your Courage ID, never your real name or email address.
+- You can change your Courage ID once every 30 days. It must not be …
+- We may change a Courage ID that breaks these rules.
```

HI: "1.7 आपकी सामग्री और Courage ID"; "हर खाते को एक Courage ID (आपका यूज़रनेम) मिलता है। अन्य उपयोगकर्ता आपका Courage ID
देखते हैं, आपका असली नाम या ई-मेल पता कभी नहीं।"; "आप अपना Courage ID हर 30 दिनों में एक बार बदल सकते हैं। …"; "जो Courage
ID इन नियमों को तोड़ता है, उसे हम बदल सकते हैं।"

### 1.9 Suspension and closing your account

```diff
-You can close your account at any time from Account settings or by writing to [support e-mail]. We may suspend …
+You can close your account at any time from Settings → Account or by writing to [support e-mail]. We may suspend …
+
+When you delete your account in Settings, it is paused for 15 days first. During those 15 days you cannot use the
+account. To keep it, sign in within the 15 days and tap "Restore my account"; signing in alone does not restore it.
+After 15 days the account is deleted and cannot be restored.
```

The new paragraph renders only while the deletion switch is ON.

HI: "आप किसी भी समय Settings → Account से … अपना खाता बंद कर सकते हैं।" and

> जब आप Settings में अपना खाता हटाते हैं, तो पहले वह 15 दिनों के लिए रोका जाता है। इन 15 दिनों में आप खाते का उपयोग
> नहीं कर सकते। खाता रखना हो तो 15 दिनों के अंदर साइन इन करें और "Restore my account" (मेरा खाता वापस लाएँ) दबाएँ;
> केवल साइन इन करने से खाता वापस नहीं आता। 15 दिनों के बाद खाता हटा दिया जाता है और उसे वापस नहीं लाया जा सकता।

---

## 2. Privacy Policy

### 2.1 What we collect and why (table)

```diff
 | Account | Name, email, password (…), Google sign-in ID | … | Consent |
+| Phone number (optional) | Your mobile number, only if you add it (Indian +91 numbers; we do not verify it) | To contact you about your account or a support request, and — only if you turn them on — for reminders (e-mail or WhatsApp) | Consent |
-| Preparation profile | Target exams, content language, exam date | Show the right exams, content and revision plan | Consent |
+| Preparation profile | Target exams, content language, exam dates, daily study time, highest qualification, state | Show the right exams, content and revision plan | Consent |
 …
-| Public profile | Username (set for you; changeable once every 30 days), leaderboard opt-in | Other users see your username, never your real name or email; your rank shows only if you opt in | Consent |
+| Public profile | Courage ID (your username; set for you; changeable once every 30 days), leaderboard opt-in | Other users see your Courage ID, never your real name or email; your rank shows only if you opt in | Consent |
+| Deletion feedback (optional) | Your answers to up to 4 multiple-choice questions when you delete your account, for example why you are leaving | Improve Courage Library | Consent |
```

New paragraph under the table, after "We do **not** collect card numbers …":

```diff
+**Phone number.** Optional. To contact you about your account or a support request, and — only if you turn them
+on — for reminders (e-mail or WhatsApp). Never shown to other students. Not used for marketing. Change or remove it
+any time in Settings.
```

The "Deletion feedback" row renders only while the deletion switch is ON.

HI rows:

| डेटा | उदाहरण | हम इसका उपयोग क्यों करते हैं | आधार |
| --- | --- | --- | --- |
| फ़ोन नंबर (वैकल्पिक) | आपका मोबाइल नंबर, केवल तभी जब आप उसे जोड़ें (भारतीय +91 नंबर; हम इसकी पुष्टि नहीं करते) | आपके खाते या आपके सहायता अनुरोध के बारे में आपसे संपर्क करने के लिए, और — केवल तभी जब आप इन्हें चालू करें — रिमाइंडर (ई-मेल या WhatsApp) के लिए | सहमति |
| तैयारी प्रोफ़ाइल | लक्ष्य परीक्षाएँ, सामग्री की भाषा, परीक्षा की तिथियाँ, रोज़ पढ़ाई का समय, सर्वोच्च योग्यता, राज्य | सही परीक्षाएँ, सामग्री और रिवीज़न योजना दिखाना | सहमति |
| सार्वजनिक प्रोफ़ाइल | Courage ID (आपका यूज़रनेम; आपके लिए बनाया गया; हर 30 दिनों में एक बार बदला जा सकता है), लीडरबोर्ड ऑप्ट-इन | अन्य उपयोगकर्ता आपका Courage ID देखते हैं, आपका असली नाम या ई-मेल कभी नहीं; आपकी रैंक तभी दिखती है जब आप ऑप्ट-इन करें | सहमति |
| खाता हटाने पर फ़ीडबैक (वैकल्पिक) | खाता हटाते समय अधिकतम 4 बहुविकल्पीय प्रश्नों के आपके उत्तर, जैसे आप क्यों जा रहे हैं | Courage Library को बेहतर बनाना | सहमति |

HI paragraph: "**फ़ोन नंबर।**" followed by the HI phone text above.

### 2.4 How long we keep data (table)

```diff
-| Account and learning data | While your account is active; deleted or anonymised within 30 days after you delete your account |
+| Account and learning data | While your account is active. When you delete your account, it is paused for 15 days so you can restore it; after that it is deleted or anonymised, at the latest 30 days after your request |
+| Deletion feedback | 12 months, stored without your name, email, Courage ID or account ID, so it does not identify you |
```

Both rows render only while the deletion switch is ON. While it is OFF, the first row keeps today's text.

HI:

| डेटा | कितने समय तक रखा जाता है |
| --- | --- |
| खाता और पढ़ाई का डेटा | जब तक आपका खाता सक्रिय है। खाता हटाने पर वह 15 दिनों के लिए रोका जाता है ताकि आप उसे वापस ला सकें; उसके बाद उसे हटा दिया जाता है या गुमनाम कर दिया जाता है, आपके अनुरोध के अधिकतम 30 दिनों के अंदर |
| खाता हटाने पर फ़ीडबैक | 12 महीने, आपके नाम, ई-मेल, Courage ID या खाता ID के बिना, इसलिए इससे आपकी पहचान नहीं होती |

### 2.5 Your rights

```diff
-- **Correct, complete or update** it (most of it from Account settings);
-- **Erase** it by deleting your account (Account settings → Delete account) or by writing to us;
+- **Correct, complete or update** it (most of it from Settings);
+- **Erase** it by deleting your account (Settings → Account → Delete my account; you can restore it within 15 days) or by writing to us;
```

The "15 days" part renders only while the deletion switch is ON.

HI: "- इसे **सुधारें, पूरा करें या अपडेट करें** (ज़्यादातर Settings से);" and "- अपना खाता हटाकर इसे **मिटवाएँ** (Settings
→ Account → Delete my account; 15 दिनों के अंदर आप उसे वापस ला सकते हैं) या हमें लिखकर;"

Not changed: 2.2 (no new processor; the phone number and the survey stay in Supabase, Mumbai), 2.3, 2.6, 2.7, Refund,
Shipping and Contact.

---

## Owner decisions (26 Dec 2026)

1. **Notice before it applies:** the owner sends the notice e-mail below (EN + HI). The legal text publishes 7 days
   after the owner confirms it was sent.
2. **When each part goes live:** the 15-day and survey text is conditional on the deletion switch. **Build
   consequence:** the phone field and the new legal text go live together, on the same publish switch. Until the
   policy says why we collect a phone number, the Settings phone row keeps showing "soon", so collection never runs
   ahead of the policy.
3. Keep "Not used for marketing".
4. Add study time, qualification and state to the Preparation profile row.
5. "Courage ID (your username)" on first use, then "Courage ID".

Also approved: the survey stores the **month only**. Open: the lawyer's review (decision 123).

---

## Student notice e-mail (draft for the owner to send)

**Subject (EN):** Changes to our Privacy Policy and Terms from {{EFFECTIVE_DATE}}
**Subject (HI):** {{EFFECTIVE_DATE}} से हमारी गोपनीयता नीति और शर्तों में बदलाव

**EN**

> Hello,
>
> We are updating our Privacy Policy and Terms of Service. The changes apply from **{{EFFECTIVE_DATE}}**. You do not
> need to do anything.
>
> What changes:
>
> - **Phone number (optional).** You will be able to add a mobile number in Settings. It is optional and used only to
>   contact you about your account or a support request, and — only if you turn them on — for reminders (e-mail or
>   WhatsApp). It is never shown to other students and not used for marketing. You can change or remove it any time.
> - **15 days to change your mind.** When you delete your account in Settings, it is paused for 15 days. Sign in and
>   tap "Restore my account" within those 15 days to keep it; signing in alone does not restore it. After that it is
>   deleted for good.
> - **Optional exit questions.** When you delete your account, we may ask up to 4 multiple-choice questions, for
>   example why you are leaving. You can skip them. Answers are kept for 12 months without your name, e-mail or
>   Courage ID.
> - **Clearer wording.** The policy now also lists your daily study time, highest qualification and state, which you
>   can set in Settings. "Username" is now called "Courage ID".
>
> Read the full text: couragelibrary.in/privacy and couragelibrary.in/terms.
> Questions? Reply to this e-mail or write to [support e-mail].
>
> — Team Courage Library

**HI**

> नमस्ते,
>
> हम अपनी गोपनीयता नीति (Privacy Policy) और सेवा की शर्तें (Terms of Service) अपडेट कर रहे हैं। ये बदलाव
> **{{EFFECTIVE_DATE}}** से लागू होंगे। आपको कुछ करने की ज़रूरत नहीं है।
>
> क्या बदल रहा है:
>
> - **फ़ोन नंबर (वैकल्पिक)।** आप Settings में अपना मोबाइल नंबर जोड़ सकेंगे। यह वैकल्पिक है और इसका उपयोग केवल आपके
>   खाते या आपके सहायता अनुरोध के बारे में आपसे संपर्क करने के लिए, और — केवल तभी जब आप इन्हें चालू करें — रिमाइंडर
>   (ई-मेल या WhatsApp) के लिए होगा। यह अन्य छात्रों को कभी नहीं दिखता और मार्केटिंग के लिए उपयोग नहीं होता। आप इसे कभी
>   भी बदल या हटा सकते हैं।
> - **फ़ैसला बदलने के लिए 15 दिन।** जब आप Settings में अपना खाता हटाते हैं, तो वह 15 दिनों के लिए रोका जाता है। खाता
>   रखना हो तो इन 15 दिनों में साइन इन करें और "Restore my account" दबाएँ; केवल साइन इन करने से खाता वापस नहीं आता।
>   उसके बाद खाता हमेशा के लिए हट जाता है।
> - **खाता हटाते समय वैकल्पिक प्रश्न।** खाता हटाते समय हम अधिकतम 4 बहुविकल्पीय प्रश्न पूछ सकते हैं, जैसे आप क्यों जा
>   रहे हैं। आप इन्हें छोड़ सकते हैं। उत्तर 12 महीने तक आपके नाम, ई-मेल या Courage ID के बिना रखे जाते हैं।
> - **साफ़ शब्द।** नीति में अब आपका रोज़ पढ़ाई का समय, सर्वोच्च योग्यता और राज्य भी लिखा है, जिन्हें आप Settings में
>   चुन सकते हैं। "Username" को अब "Courage ID" कहा जाता है।
>
> पूरा पाठ पढ़ें: couragelibrary.in/privacy और couragelibrary.in/terms।
> कोई प्रश्न? इस ई-मेल का जवाब दें या [support e-mail] पर लिखें।
>
> — टीम Courage Library

`{{EFFECTIVE_DATE}}` = the send date + 7 days. The owner sends it; nothing is sent from the build.

**SENT by the owner on 26 Dec 2026** (effective date in the e-mail: 2 January 2027). `LEGAL_V2_DATE` = `2027-01-02`,
set on or after 2 January 2027 (India time) — never earlier: any real date turns v2 + the phone field on at once.

## Build notes

- Survey rows are not linkable back to the deletion: `answered_month date` (the 1st of the month), never a timestamp.
  The 12-month purge works on that month.
- The phone number stays out of every public view, leaderboard and profile read, pinned by a gate (GATE-SEARCH-WIDE
  included).
- In-app copy:
  - "Removed after 7 days" → "Removed after 15 days".
  - "The 7 days are over" → "The 15 days are over".
  - The delete step: "Sign in and tap Restore within 15 days".
  - "Account set to be deleted" (owner 26 Dec 2026): "Sign in and tap Restore my account before then." + the Hindi line.
