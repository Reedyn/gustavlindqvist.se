/* eslint-disable no-console */
export default async () => {
	const HARDCOVER_API_URL = 'https://api.hardcover.app/v1/graphql';
	const HARDCOVER_BEARER_TOKEN = process.env.HARDCOVER_BEARER_TOKEN;

	const query = `
  query CurrentlyReading {
    me {
      user_books(
        where: {
          status_id: { _eq: 2 }
        }
        order_by: { updated_at: desc }
      ) {
        id
        date_added
        rating

        book {
          id
          title
          slug
          pages
          image {
            url
          }
          contributions {
            author {
              name
            }
          }
        }

        user_book_reads(
          order_by: { id: desc }
          limit: 1
        ) {
          started_at
          progress_pages
          progress_seconds
        }
      }
    }
  }
`;

	const getCurrentlyReadingBooks = async function () {
		const response = await fetch(HARDCOVER_API_URL, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${HARDCOVER_BEARER_TOKEN}`,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify({ query }),
		});

		const result = await response.json();

		if (!response.ok) {
			throw new Error(`Hardcover HTTP ${response.status}: ${JSON.stringify(result)}`);
		}

		if (result.errors?.length) {
			throw new Error(`Hardcover GraphQL error: ${JSON.stringify(result.errors)}`);
		}
		return result?.data?.me[0]?.user_books;
	};

	const currentlyReadingBooks = await getCurrentlyReadingBooks();

	console.log(currentlyReadingBooks);
	console.log(currentlyReadingBooks[0]?.book?.image?.url);
	console.log(currentlyReadingBooks[0]?.book?.contributions);

	return {
		currently_reading: currentlyReadingBooks,
	};
};
