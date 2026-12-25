-- The last thing the owner was sent about an incident: 'down', then 'up'. NULL until the first message.
ALTER TABLE incidents ADD COLUMN told TEXT;
