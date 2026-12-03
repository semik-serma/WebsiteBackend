import axios from 'axios';
import { OAuth2Client } from 'google-auth-library';
import User from '../models/userModels.js';
import { tokengenerate } from '../utils/generatetoken.js';
import { errorResponse, successResponse } from '../utils/response.js';

const google = new OAuth2Client();
const defaultRedirectUri = 'http://localhost:3000/auth/google/callback';

export const getGoogleAuthUrl = (req, res) => {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
        return errorResponse(res, 'Google sign-in is not configured', 500);
    }

    const redirectUri = req.query.redirect_uri || defaultRedirectUri;
    if (typeof redirectUri !== 'string') {
        return errorResponse(res, 'Invalid redirect URI', 400);
    }

    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        prompt: 'select_account'
    });
    const url = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
    return successResponse(res, 'Google Auth URL generated', { url });
};

export const googleLogin = (req, res) => {
    const credential = req.body?.credential;
    if (typeof credential !== 'string' || !credential.trim()) {
        return errorResponse(res, 'Google ID token is required in credential', 400);
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
        return errorResponse(res, 'Google sign-in is not configured', 500);
    }

    return signInWithGoogle(res, credential.trim(), clientId);
};

export const googleAuthCallback = async (req, res) => {
    const { code, redirectUri = defaultRedirectUri } = req.body || {};
    if (typeof code !== 'string' || !code.trim()) {
        return errorResponse(res, 'Authorization code is required', 400);
    }
    if (typeof redirectUri !== 'string' || !redirectUri.trim()) {
        return errorResponse(res, 'Invalid redirect URI', 400);
    }

    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    if (!clientId || !clientSecret) {
        return errorResponse(res, 'Google sign-in is not configured', 500);
    }

    let tokenResponse;
    try {
        tokenResponse = await axios.post('https://oauth2.googleapis.com/token', new URLSearchParams({
            code: code.trim(),
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code'
        }), { timeout: 10000 });
    } catch (error) {
        const status = error.response?.data?.error === 'invalid_grant' ? 401 : 502;
        return errorResponse(res, 'Google authorization failed', status);
    }

    return signInWithGoogle(res, tokenResponse.data?.id_token, clientId);
};

async function signInWithGoogle(res, idToken, clientId) {
    res.set('Cache-Control', 'no-store');
    let profile;
    try {
        const ticket = await google.verifyIdToken({ idToken, audience: clientId });
        profile = ticket.getPayload();
    } catch {
        return errorResponse(res, 'Invalid Google ID token', 401);
    }

    const email = typeof profile?.email === 'string' ? profile.email.trim().toLowerCase() : '';
    if (!profile?.sub || !email || profile.email_verified !== true) {
        return errorResponse(res, 'Google account must have a verified email address', 401);
    }

    try {
        let user;
        try {
            user = await findOrCreateGoogleUser(profile, email);
        } catch (error) {
            if (error.code !== 11000) throw error;
            user = await findOrCreateGoogleUser(profile, email);
        }
        if (!user) {
            return errorResponse(res, 'This email is already registered. Use your existing sign-in method.', 409);
        }

        const payload = {
            id: user._id,
            email: user.email,
            firstname: user.firstname,
            lastname: user.lastname,
            role: user.role,
            avatar: user.avatar || ''
        };
        return successResponse(res, 'Google login successful', { data: payload, token: tokengenerate(payload) });
    } catch {
        return errorResponse(res, 'Server error during Google authentication', 500);
    }
}

async function findOrCreateGoogleUser(profile, email) {
    const { sub: googleId, given_name, family_name, name, picture, hd } = profile;
    const [firstName, ...lastNameParts] = (name || '').trim().split(/\s+/);
    const firstname = given_name || firstName || 'User';
    const lastname = family_name || lastNameParts.join(' ');
    const lastSeen = new Date();
    const linkedUser = await User.findOne({ googleId });
    const escapedEmail = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingUser = linkedUser || await User.findOne({ email: new RegExp(`^${escapedEmail}$`, 'i') });
    if (existingUser) {
        // Google can vouch for current ownership of Gmail and Workspace addresses.
        const googleManagesEmail = email.endsWith('@gmail.com') || Boolean(hd);
        if (existingUser.googleId !== googleId && (!googleManagesEmail || existingUser.googleId)) {
            return null;
        }

        return User.findOneAndUpdate({
            _id: existingUser._id,
            $or: [{ googleId: null }, { googleId }]
        }, {
            googleId,
            lastSeen,
            ...(picture && { avatar: picture }),
            ...(!existingUser.firstname && { firstname }),
            ...(!existingUser.lastname && { lastname })
        }, { returnDocument: 'after' });
    }

    return User.create({ email, googleId, firstname, lastname, avatar: picture || '', authProvider: 'google', lastSeen });
}
