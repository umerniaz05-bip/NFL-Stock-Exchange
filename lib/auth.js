// User accounts: sign up, log in, log out, and "who is logged in?".
//
// How it works:
//   * Supabase Auth stores the account and checks the password.
//   * After a successful sign-up/login, the server stores ONLY the user's
//     Supabase Auth id in a signed, HTTP-only cookie (cookie-session).
//     Browser JavaScript can't read it, and any tampering breaks the
//     signature, so the cookie is ignored.
//   * On every request, loadUser() turns that id into the user's portfolio
//     row in public.users. Routes use req.user and never trust a user id
//     sent by the browser.
//   * The Supabase secret key stays on the server (it is only read from
//     process.env and never sent to a page).

const express = require("express");
const cookieSession = require("cookie-session");
const { createClient } = require("@supabase/supabase-js");
const supabase = require("../database");

const SESSION_DAYS = 7;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A separate, throw-away Supabase client for password checks, so logging a
// user in never changes the server's main (secret-key) client.
// Exposed on `deps` so tests can replace it.
const deps = {
    createAuthClient: () => createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    })
};

function sessionMiddleware() {
    const secret = process.env.SESSION_SECRET;
    if (!secret || secret.length < 32) {
        throw new Error("SESSION_SECRET must be set to at least 32 random characters");
    }
    return cookieSession({
        name: "nflse_session",
        keys: [secret],
        maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000, // stay logged in for 7 days
        httpOnly: true,                              // not readable by page JavaScript
        sameSite: "lax",                             // not sent on cross-site form posts
        secure: process.env.NODE_ENV === "production" // HTTPS-only on Render
    });
}

// Attach the logged-in user's portfolio (or null) to every request
async function loadUser(req, res, next) {
    req.user = null;
    res.locals.currentUser = null;

    const authUserId = req.session && req.session.uid;
    if (!authUserId) return next();

    try {
        const { data, error } = await supabase
            .from("users")
            .select("id, username")
            .eq("auth_user_id", authUserId)
            .maybeSingle();
        if (error) throw error;

        if (!data) {           // account deleted: forget the session
            req.session = null;
            return next();
        }

        req.user = { id: data.id, authUserId, email: data.username };
        res.locals.currentUser = req.user;
        next();
    } catch (error) {
        next(error);
    }
}

// Protect a route: logged-out visitors are sent to the login page
function requireLogin(req, res, next) {
    if (!req.user) return res.redirect("/login");
    next();
}

function readCredentials(body) {
    const email = String(body?.email || "").trim().toLowerCase();
    const password = String(body?.password || "");
    return { email, password };
}

const router = express.Router();

router.get("/signup", (req, res) => {
    if (req.user) return res.redirect("/");
    res.render("signup");
});

router.post("/signup", async (req, res) => {
    const { email, password } = readCredentials(req.body);

    if (!EMAIL_PATTERN.test(email) || email.length > 254) {
        return res.status(400).render("signup", { error: "Please enter a valid email address.", email });
    }
    if (password.length < 8 || password.length > 72) {
        return res.status(400).render("signup", { error: "Password must be 8-72 characters.", email });
    }

    try {
        // Created as already-confirmed so students can log in straight away.
        const { data, error } = await supabase.auth.admin.createUser({
            email, password, email_confirm: true
        });

        if (error) {
            const exists = /already|exists|registered/i.test(error.message);
            return res.status(400).render("signup", {
                error: exists ? "An account with that email already exists." : "Unable to create account.",
                email
            });
        }

        // The database trigger creates the $10,000 portfolio. Check it.
        const { data: portfolio, error: portfolioError } = await supabase
            .from("users").select("id").eq("auth_user_id", data.user.id).maybeSingle();
        if (portfolioError || !portfolio) {
            console.error("Signup error: portfolio was not created for", data.user.id);
            return res.status(500).render("signup", { error: "Account created, but the portfolio could not be set up.", email });
        }

        req.session = { uid: data.user.id };
        res.redirect("/");
    } catch (error) {
        console.error("Signup error:", error.message);
        res.status(500).render("signup", { error: "Unable to create account.", email });
    }
});

router.get("/login", (req, res) => {
    if (req.user) return res.redirect("/");
    res.render("login");
});

router.post("/login", async (req, res) => {
    const { email, password } = readCredentials(req.body);

    try {
        const { data, error } = await deps.createAuthClient()
            .auth.signInWithPassword({ email, password });

        if (error || !data?.user) {
            return res.status(401).render("login", { error: "Invalid email or password.", email });
        }

        req.session = { uid: data.user.id };
        res.redirect("/");
    } catch (error) {
        console.error("Login error:", error.message);
        res.status(500).render("login", { error: "Unable to log in right now.", email });
    }
});

router.post("/logout", (req, res) => {
    req.session = null;
    res.redirect("/");
});

module.exports = { deps, sessionMiddleware, loadUser, requireLogin, router };
