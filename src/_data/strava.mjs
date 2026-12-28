/* eslint-disable no-console */
import nodeFetch from 'node-fetch';
import fetch from '@11ty/eleventy-fetch';
import 'dotenv/config';

/**
 * Loads Strava data for Eleventy by resolving a valid access token and fetching
 * athlete details and recent public activities.
 *
 * @returns {Promise<{athlete: Object, activities: Array}>} Strava athlete data
 * and visible activity data.
 */
export default async () => {
	/**
	 * Persists updated Strava OAuth tokens and their expiry date to Directus.
	 *
	 * @param {string} access_token - Strava OAuth access token.
	 * @param {string} refresh_token - Strava OAuth refresh token.
	 * @param {string} expiration_date - ISO timestamp for when the access token expires.
	 * @returns {Promise<Object|undefined>} Updated Directus Strava token data, or
	 * undefined if the request fails.
	 */
	async function setToken (access_token, refresh_token, expiration_date) {
		let config = {
			headers: {
				authorization: 'Bearer ' + process.env.DIRECTUS_TOKEN,
				'Content-Type': 'application/json',
			},
			method: 'PATCH',
			body: JSON.stringify({
				access_token: access_token,
				refresh_token: refresh_token,
				expiration_date: expiration_date,
			}),
		};

		let response = await nodeFetch(`https://cms.gustavlindqvist.se/items/strava`, config);

		if (response.ok) {
			let jsonResponse = await response.json();
			return jsonResponse.data;
		}
		return undefined;
	}

	/**
	 * Fetches the stored Strava OAuth token data from Directus.
	 *
	 * @returns {Promise<Object|undefined>} Stored Strava token data, or undefined if
	 * the request fails.
	 */
	async function getToken () {
		let config = {
			headers: {
				authorization: 'Bearer ' + process.env.DIRECTUS_TOKEN,
				'Content-Type': 'application/json',
			},
			method: 'GET',
		};

		let response = await nodeFetch(`https://cms.gustavlindqvist.se/items/strava`, config);

		if (response.ok) {
			let jsonResponse = await response.json();
			return jsonResponse.data;
		}
		return undefined;
	}

	/**
	 * Returns a valid Strava access token, refreshing and persisting it when the
	 * stored token is missing or expired.
	 *
	 * @returns {Promise<string>} A valid Strava OAuth access token.
	 */
	async function getAccessToken () {
		const tokens = await getToken();

		if (!tokens) {
			throw new Error('No tokens found in Directus.');
		}

		// Missing expiration dates count as expired so tokens get refreshed.
		function parseExpiry (value) {
			if (!value) return new Date(0);
			return new Date(value);
		}

		const expirationDate = parseExpiry(tokens.expiration_date);

		if (typeof tokens.access_token === 'undefined' || expirationDate < new Date()) {
			let response = await nodeFetch('https://www.strava.com/api/v3/oauth/token', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
				},
				body: JSON.stringify({
					client_id: process.env.STRAVA_CLIENTID,
					client_secret: process.env.STRAVA_SECRET,
					grant_type: 'refresh_token',
					refresh_token: tokens.refresh_token,
				}),
			});

			if (!response.ok) {
				const errorText = await response.text();

				// Local and remote builds share these tokens in Directus
				// and Strava refresh tokens are single-use. If both build
				// at the same time, one refresh fails because the other
				// already rotated the token. The winning build has stored
				// new tokens in Directus, so use those instead of failing.
				const freshTokens = await getToken();

				if (
					freshTokens &&
					freshTokens.refresh_token !== tokens.refresh_token &&
					typeof freshTokens.access_token !== 'undefined' &&
					parseExpiry(freshTokens.expiration_date) >= new Date()
				) {
					return freshTokens.access_token;
				}

				throw new Error(
					`Strava token refresh failed: ${response.status} ${errorText}`,
				);
			}

			const newTokens = await response.json();

			if (
				typeof newTokens.access_token === 'undefined' ||
				typeof newTokens.expires_at === 'undefined'
			) {
				throw new Error(
					'Strava token refresh returned an unexpected response: ' +
						JSON.stringify(newTokens),
				);
			}

			await setToken(
				newTokens.access_token,
				newTokens.refresh_token,
				new Date(newTokens.expires_at * 1000).toISOString(),
			);

			return newTokens.access_token;
		}
		return tokens.access_token;
	}

	const accessToken = await getAccessToken();

	/**
	 * Fetches the authenticated Strava athlete profile.
	 *
	 * @returns {Promise<Object>} Strava athlete profile data.
	 */
	async function getAthlete () {
		const athlete = await fetch('https://www.strava.com/api/v3/athlete', {
			duration: '1d',
			type: 'json',
			directory: '.cache',
			fetchOptions: {
				headers: { Authorization: 'Bearer ' + accessToken },
			},
		});

		console.log('[' + '\x1b[33m%s\x1b[0m', 'Strava' + '\x1b[0m' + ']:', 'loaded athlete');
		return athlete;
	}

	/**
	 * Fetches recent Strava activities, enriches them with display-friendly fields,
	 * filters out non-public activities, and returns the visible activities.
	 *
	 * @returns {Promise<Array>} Public Strava activities with calculated date, distance,
	 * pace, and average speed fields.
	 */
	async function getActivities () {
		const activities = await fetch(
			'https://www.strava.com/api/v3/athlete/activities?per_page=200',
			{
				duration: '1h',
				type: 'json',
				directory: '.cache',
				fetchOptions: {
					headers: { Authorization: 'Bearer ' + accessToken },
				},
			},
		);

		activities.forEach((activity) => {
			activity.start_date = new Date(activity.start_date);
			if (activity.type === 'Run' || activity.type === 'Walk') {
				const pace =
					activity.workout_type === 1
						? (activity.elapsed_time / activity.distance) * 1000
						: (activity.moving_time / activity.distance) * 1000;

				let wholeSeconds = Math.round(pace % 60);
				wholeSeconds = String(wholeSeconds).padStart(2, '0');
				let wholeMinutes = (pace - (pace % 60)) / 60;

				activity.pace = wholeMinutes + ':' + wholeSeconds;
			}
			activity.distance_km = Number(activity.distance / 1000).toFixed(1);
			activity.average_speed_km = Math.round(activity.average_speed * 3.6);
		});

		const visibleActivities = activities.filter((activity) => {
			return activity.visibility === 'everyone';
		});

		console.log(
			'[' + '\x1b[33m%s\x1b[0m',
			'Strava' + '\x1b[0m' + ']:',
			'loaded',
			visibleActivities.length + ' activities',
		);
		return visibleActivities;
	}

	return {
		athlete: await getAthlete(),
		activities: await getActivities(),
	};
};
