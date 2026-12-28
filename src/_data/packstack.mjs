/* eslint-disable no-console */
import nodeFetch from 'node-fetch';
import 'dotenv/config';

const PACKSTACK_ISSUER = 'https://api.packstack.io';
const PACKSTACK_MCP_URL = `${PACKSTACK_ISSUER}/mcp`;
const DIRECTUS_URL = 'https://cms.gustavlindqvist.se/items/packstack';

export default async () => {
	// ─── Directus token storage (same pattern as strava.mjs) ──────────────

	async function setToken (access_token, refresh_token, expiration_date) {
		const response = await nodeFetch(DIRECTUS_URL, {
			headers: {
				authorization: 'Bearer ' + process.env.DIRECTUS_TOKEN,
				'Content-Type': 'application/json',
			},
			method: 'PATCH',
			body: JSON.stringify({
				access_token,
				refresh_token,
				expiration_date,
			}),
		});

		if (response.ok) {
			const jsonResponse = await response.json();
			return jsonResponse.data;
		}
		return undefined;
	}

	async function getToken () {
		const response = await nodeFetch(DIRECTUS_URL, {
			headers: {
				authorization: 'Bearer ' + process.env.DIRECTUS_TOKEN,
				'Content-Type': 'application/json',
			},
			method: 'GET',
		});

		if (response.ok) {
			const jsonResponse = await response.json();
			return jsonResponse.data;
		}
		return undefined;
	}

	// ─── OAuth token refresh ──────────────────────────────────────────────

	async function getAccessToken () {
		const tokens = await getToken();

		if (!tokens) {
			throw new Error('No tokens found in Directus. Run scripts/packstack-setup.mjs first.');
		}

		// Missing expiration dates count as expired so tokens get refreshed.
		function parseExpiry (value) {
			if (!value) return new Date(0);
			return new Date(value);
		}

		const expirationDate = parseExpiry(tokens.expiration_date);
		const clientId = tokens.client_id || process.env.PACKSTACK_CLIENT_ID;

		if (!clientId) {
			throw new Error('No client_id found. Run scripts/packstack-setup.mjs first.');
		}

		if (typeof tokens.access_token === 'undefined' || expirationDate < new Date()) {
			console.log(
				'[' + '\x1b[34m%s\x1b[0m',
				'Packstack' + '\x1b[0m' + ']:',
				'access token expired, refreshing...',
			);

			const response = await nodeFetch(`${PACKSTACK_ISSUER}/oauth/token`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/x-www-form-urlencoded',
				},
				body: new URLSearchParams({
					grant_type: 'refresh_token',
					refresh_token: tokens.refresh_token,
					client_id: clientId,
					resource: PACKSTACK_MCP_URL,
				}).toString(),
			});

			if (!response.ok) {
				const text = await response.text();
				throw new Error(`Token refresh failed: ${response.status} ${text}`);
			}

			const newTokens = await response.json();
			const newExpiryDate = newTokens.expires_in
				? new Date(Date.now() + newTokens.expires_in * 1000).toISOString()
				: new Date(Date.now() + 3600 * 1000).toISOString();

			await setToken(
				newTokens.access_token,
				newTokens.refresh_token || tokens.refresh_token,
				newExpiryDate,
			);

			return newTokens.access_token;
		}

		return tokens.access_token;
	}

	// ─── MCP JSON-RPC client ──────────────────────────────────────────────

	let requestId = 0;

	async function mcpCall (accessToken, method, params = {}) {
		const response = await nodeFetch(PACKSTACK_MCP_URL, {
			method: 'POST',
			headers: {
				authorization: 'Bearer ' + accessToken,
				'Content-Type': 'application/json',
				Accept: 'application/json, text/event-stream',
			},
			body: JSON.stringify({
				jsonrpc: '2.0',
				id: ++requestId,
				method,
				params,
			}),
		});

		if (!response.ok) {
			const text = await response.text();
			throw new Error(`MCP request failed: ${response.status} ${text}`);
		}

		const data = await response.json();

		if (data.error) {
			throw new Error(`MCP error ${data.error.code}: ${data.error.message}`);
		}

		return data.result;
	}

	/**
	 * Call an MCP tool and extract the structured data from the response.
	 * Handles both structuredContent and text content (JSON string).
	 */
	async function callTool (accessToken, toolName, args = {}) {
		const result = await mcpCall(accessToken, 'tools/call', {
			name: toolName,
			arguments: args,
		});

		if (result.structuredContent) {
			return result.structuredContent;
		}

		if (result.content && Array.isArray(result.content)) {
			const textContent = result.content.find((c) => c.type === 'text');
			if (textContent) {
				try {
					return JSON.parse(textContent.text);
				} catch {
					return textContent.text;
				}
			}
		}

		return result;
	}

	// ─── Category mapping: MCP string name → site metadata ────────────────
	// Maps Packstack's category names to the numeric IDs, Swedish names,
	// icons and colors used by the site templates.

	const categoryMap = {
		Pack: {
			category_id: 6,
			name: 'Väskor',
			icon: 'bag-personal',
			color: 'oklch(45% 0.16 272)',
			sort_order: 1,
		},
		Shelter: {
			category_id: 7,
			name: 'Skydd',
			icon: 'tent',
			color: 'oklch(70% 0.155 131)',
			sort_order: 2,
		},
		'Sleep System': {
			category_id: 4,
			name: 'Sovsystem',
			icon: 'sleep',
			color: 'oklch(54% 0.2 3)',
			sort_order: 3,
		},
		Clothing: {
			category_id: 1,
			name: 'Kläder',
			icon: 'tshirt-crew',
			color: 'oklch(45% 0.18 293)',
			sort_order: 4,
		},
		Footwear: {
			category_id: 1,
			name: 'Kläder',
			icon: 'tshirt-crew',
			color: 'oklch(45% 0.18 293)',
			sort_order: 4,
		},
		Cookware: {
			category_id: 2,
			name: 'Matlagning & vattenrening',
			icon: 'campfire',
			color: 'oklch(74% 0.18 54)',
			sort_order: 5,
		},
		'Water System': {
			category_id: 2,
			name: 'Matlagning & vattenrening',
			icon: 'campfire',
			color: 'oklch(74% 0.18 54)',
			sort_order: 5,
		},
		'Electronics & other accessories': {
			category_id: 202,
			name: 'Elektronik & övriga tillbehör',
			icon: 'battery-charging',
			color: 'oklch(88% 0.18 95)',
			sort_order: 6,
		},
		Electronics: {
			category_id: 202,
			name: 'Elektronik & övriga tillbehör',
			icon: 'battery-charging',
			color: 'oklch(88% 0.18 95)',
			sort_order: 6,
		},
		Toiletries: {
			category_id: 8,
			name: 'Säkerhets- & toalettartiklar',
			icon: 'medical-bag',
			color: 'oklch(56% 0.22 28)',
			sort_order: 7,
		},
		Camera: {
			category_id: 15,
			name: 'Fotografering',
			icon: 'camera',
			color: 'oklch(65% 0.15 240)',
			sort_order: 8,
		},
		Consumables: {
			category_id: 204,
			name: 'Förbrukningsvaror',
			icon: 'food-hot-dog',
			color: 'oklch(61% 0.10 39)',
			sort_order: 9,
		},
		Food: {
			category_id: 204,
			name: 'Förbrukningsvaror',
			icon: 'food-hot-dog',
			color: 'oklch(61% 0.10 39)',
			sort_order: 9,
		},
		'Food & Water': {
			category_id: 204,
			name: 'Förbrukningsvaror',
			icon: 'food-hot-dog',
			color: 'oklch(61% 0.10 39)',
			sort_order: 9,
		},
		Miscellaneous: {
			category_id: 3,
			name: 'Övrigt',
			icon: 'tools',
			sort_order: 10,
		},
	};

	const defaultCategory = {
		category_id: 3,
		name: 'Övrigt',
		icon: 'tools',
		sort_order: 99,
	};

	// ─── Data fetching ────────────────────────────────────────────────────

	const accessToken = await getAccessToken();

	async function listTrips () {
		const result = await callTool(accessToken, 'list_trips', {
			when: 'all',
		});

		const trips = result?.trips || (Array.isArray(result) ? result : []);

		console.log(
			'[' + '\x1b[34m%s\x1b[0m',
			'Packstack' + '\x1b[0m' + ']:',
			'found',
			trips.length + ' trips',
		);

		return trips;
	}

	/**
	 * Transform a single MCP item into the nested structure expected
	 * by the pack shortcode.
	 *
	 * MCP shape (flat):
	 *   { name, brand: string|null, product: string|null, weight: {grams},
	 *     quantity, worn, consumable, notes, category: string, ... }
	 *
	 * Target shape (nested, from shortcode):
	 *   { quantity, worn, consumable, sort_order,
	 *     item: { name, weight: number, notes, consumable,
	 *             brand: {name}|null, product: {name}|null,
	 *             product_variant: {name}|null,
	 *             category: {category_id} } }
	 */
	function mapItem (mcpItem, categoryName) {
		const weightGrams = mcpItem.weight?.grams ?? mcpItem.weight ?? 0;

		return {
			quantity: mcpItem.quantity ?? 1,
			worn: mcpItem.worn ?? false,
			consumable: mcpItem.consumable ?? false,
			sort_order: 0,
			item: {
				name: mcpItem.name || 'Unknown',
				weight: weightGrams,
				notes: mcpItem.notes || '',
				consumable: mcpItem.consumable ?? false,
				brand: mcpItem.brand ? { name: mcpItem.brand } : null,
				product: mcpItem.product ? { name: mcpItem.product } : null,
				product_variant: mcpItem.product_variant ? { name: mcpItem.product_variant } : null,
				category: { category_id: getCategoryId(categoryName) },
			},
		};
	}

	function getCategoryId (categoryName) {
		return categoryMap[categoryName]?.category_id ?? defaultCategory.category_id;
	}

	/**
	 * Transform a full MCP get_trip response into the shape expected
	 * by the site templates. Each pack in the trip becomes one entry
	 * in the output array.
	 */
	function processTrip (mcpData) {
		const packs = [];

		for (const mcpPack of mcpData.packs || []) {
			const pack = {};
			const contents = [];

			for (const mcpCategory of mcpPack.categories || []) {
				const categoryName = mcpCategory.category;
				const meta = categoryMap[categoryName] || defaultCategory;

				const items = (mcpCategory.items || []).map((item) => mapItem(item, categoryName));

				// Calculate category total weight from items
				const categoryTotalWeight = items.reduce((sum, item) => {
					return sum + item.item.weight * item.quantity;
				}, 0);

				contents.push({
					category_id: meta.category_id,
					name: meta.name,
					icon: meta.icon,
					color: meta.color,
					sort_order: meta.sort_order,
					total_weight: categoryTotalWeight,
					items,
				});
			}

			contents.sort((a, b) => a.sort_order - b.sort_order);

			// Use precomputed totals from the API (authoritative)
			const totals = mcpPack.totals || {};

			pack.name = mcpData.trip?.title || mcpPack.title || 'Unknown';
			pack.id = mcpPack.pack_id;
			pack.public_url = mcpData.trip?.public_url;
			pack.public_id = mcpData.trip?.public_url
				? mcpData.trip.public_url.replace(/\/$/, '').split('/').pop()
				: undefined;
			pack.pack_id = mcpData.trip?.trip_id || mcpPack.pack_id;
			pack.total_weight = totals.total_weight?.grams ?? 0;
			pack.base_weight = totals.base_weight?.grams ?? 0;
			pack.worn_weight = totals.worn_weight?.grams ?? 0;
			pack.consumables_weight = totals.consumable_weight?.grams ?? 0;
			pack.contents = contents;

			// Big three: Pack (6) + Shelter (7) + Sleep System (4)
			pack.big_three = contents
				.filter((c) => [6, 7, 4].includes(c.category_id))
				.reduce((sum, c) => sum + c.total_weight, 0);

			// Trip metadata
			pack.trip = {
				title: mcpData.trip?.title,
				location: mcpData.trip?.location,
				start_date: mcpData.trip?.start_date,
				end_date: mcpData.trip?.end_date,
				public_url: mcpData.trip?.public_url,
				public_id: mcpData.trip?.public_url
					? mcpData.trip.public_url.replace(/\/$/, '').split('/').pop()
					: undefined,
				visibility: mcpData.trip?.visibility,
			};

			console.log(
				'[' + '\x1b[34m%s\x1b[0m',
				'Packstack' + '\x1b[0m' + ']:',
				'Loaded pack:',
				pack.name,
				pack.trip.public_id,
				pack.trip.public_url,
				`(${contents.length} categories, ${totals.item_count ?? 0} items)`,
			);

			packs.push(pack);
		}

		return packs;
	}

	// ─── Main: fetch all trips ────────────────────────────────────────────

	const packstack = { packs: [] };

	try {
		const trips = await listTrips();

		for (const trip of trips) {
			const tripId = trip.trip_id || trip.id;
			if (!tripId) continue;

			try {
				const tripData = await callTool(accessToken, 'get_trip', {
					trip_id: tripId,
					format: 'json',
				});

				const packs = processTrip(tripData);
				packstack.packs.push(...packs);
			} catch (err) {
				console.error(
					'[' + '\x1b[34m%s\x1b[0m',
					'Packstack' + '\x1b[0m' + ':',
					`Failed to fetch trip ${tripId}:`,
					err.message,
				);
			}
		}

		packstack.packs.sort((a, b) => a.name.localeCompare(b.name));
	} catch (err) {
		console.error('[' + '\x1b[34m%s\x1b[0m', 'Packstack' + '\x1b[0m' + ':', err.message);
	}

	return packstack;
};
