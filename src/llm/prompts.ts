// Pre-built extraction prompts for common use cases

export const PROMPTS = {
  // Contact information extraction
  contactInfo: {
    prompt: 'Extract contact information from this page including email addresses, phone numbers, and physical addresses.',
    schema: {
      emails: 'array of email addresses found',
      phones: 'array of phone numbers found',
      addresses: 'array of physical addresses found',
      socialLinks: 'array of social media profile URLs',
    },
  },

  // Company information extraction
  companyInfo: {
    prompt: 'Extract company information from this page.',
    schema: {
      companyName: 'string - the company name',
      description: 'string - brief description of what the company does',
      foundedYear: 'number or null - year the company was founded',
      headquarters: 'string or null - headquarters location',
      employeeCount: 'string or null - number of employees or range',
      industry: 'string or null - primary industry',
      website: 'string or null - official website URL',
    },
  },

  // Product information extraction
  productInfo: {
    prompt: 'Extract product information from this page.',
    schema: {
      name: 'string - product name',
      price: 'number or null - price in base currency',
      currency: 'string or null - currency code (USD, EUR, etc)',
      description: 'string - product description',
      features: 'array of strings - key features',
      availability: 'string - in stock, out of stock, etc',
      rating: 'number or null - average rating if available',
      reviewCount: 'number or null - number of reviews',
    },
  },

  // Article/content extraction
  articleContent: {
    prompt: 'Extract the main article content from this page.',
    schema: {
      title: 'string - article title',
      author: 'string or null - author name',
      publishDate: 'string or null - publication date in ISO format',
      content: 'string - main article text content',
      summary: 'string - brief summary of the article (2-3 sentences)',
      tags: 'array of strings - article tags or categories',
    },
  },

  // Job listing extraction
  jobListing: {
    prompt: 'Extract job listing information from this page.',
    schema: {
      title: 'string - job title',
      company: 'string - company name',
      location: 'string - job location',
      remote: 'boolean - whether remote work is offered',
      salary: 'string or null - salary range if mentioned',
      description: 'string - job description',
      requirements: 'array of strings - job requirements',
      benefits: 'array of strings - job benefits',
      applicationUrl: 'string or null - URL to apply',
    },
  },

  // Event extraction
  eventInfo: {
    prompt: 'Extract event information from this page.',
    schema: {
      name: 'string - event name',
      date: 'string or null - event date in ISO format',
      time: 'string or null - event time',
      location: 'string or null - event location/venue',
      description: 'string - event description',
      price: 'string or null - ticket price or "free"',
      organizer: 'string or null - event organizer',
      registrationUrl: 'string or null - URL to register',
    },
  },

  // Real estate listing extraction
  realEstateListing: {
    prompt: 'Extract real estate listing information from this page.',
    schema: {
      title: 'string - listing title',
      price: 'number or null - listing price',
      currency: 'string - currency code',
      propertyType: 'string - house, apartment, condo, etc',
      bedrooms: 'number or null - number of bedrooms',
      bathrooms: 'number or null - number of bathrooms',
      squareFeet: 'number or null - square footage',
      address: 'string - property address',
      description: 'string - property description',
      features: 'array of strings - property features',
      agentName: 'string or null - listing agent name',
      agentPhone: 'string or null - agent phone number',
    },
  },
};

export type PromptKey = keyof typeof PROMPTS;

export function getPrompt(key: PromptKey): { prompt: string; schema: Record<string, string> } {
  return PROMPTS[key];
}
